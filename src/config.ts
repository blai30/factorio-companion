// Locates the Factorio install and user data directories and reads settings from the environment and the Settings page.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseEnv } from 'node:util'

import { z } from 'zod'

import type { UserSettings } from './shared/types.ts'

const EXE_RELATIVE = path.join('bin', 'x64', 'factorio.exe')

function registrySteamPaths(): string[] {
  if (process.platform !== 'win32') return []
  const result: string[] = []
  for (const [key, value] of [
    ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
    ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'],
  ] as const) {
    try {
      const out = execFileSync('reg', ['query', key, '/v', value], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const match = out.match(/REG_SZ\s+(.+)/)
      if (match?.[1]) result.push(match[1].trim())
    } catch {
      // Key not present.
    }
  }
  return result
}

function steamRoots(): string[] {
  return process.platform === 'win32'
    ? [...registrySteamPaths(), 'C:\\Program Files (x86)\\Steam']
    : [
        path.join(os.homedir(), '.steam', 'steam'),
        path.join(os.homedir(), '.local', 'share', 'Steam'),
      ]
}

let cachedSteamRoot: string | null | undefined

/** Steam's install folder, or null when Steam isn't installed. */
export function steamRoot(): string | null {
  cachedSteamRoot ??= steamRoots().find((root) => fs.existsSync(root)) ?? null
  return cachedSteamRoot
}

function steamLibraries(): string[] {
  const libraries: string[] = []
  for (const root of steamRoots()) {
    libraries.push(root)
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf')
    if (fs.existsSync(vdf)) {
      const text = fs.readFileSync(vdf, 'utf8')
      for (const match of text.matchAll(/"path"\s+"([^"]+)"/g)) {
        if (match[1]) libraries.push(match[1].replaceAll('\\\\', '\\'))
      }
    }
  }
  return [...new Set(libraries.map((l) => path.normalize(l)))]
}

export function findFactorioExe(): string | null {
  const candidates = [
    ...steamLibraries().map((lib) =>
      path.join(lib, 'steamapps', 'common', 'Factorio', EXE_RELATIVE)
    ),
    path.join('C:\\Program Files\\Factorio', EXE_RELATIVE),
    path.join('C:\\Program Files (x86)\\Factorio', EXE_RELATIVE),
  ]
  return candidates.find((c) => fs.existsSync(c)) ?? null
}

function defaultUserDataDir(): string {
  if (process.platform === 'win32')
    return path.join(
      process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'),
      'Factorio'
    )
  if (process.platform === 'darwin')
    return path.join(os.homedir(), 'Library', 'Application Support', 'factorio')
  return path.join(os.homedir(), '.factorio')
}

function defaultAppHome(): string {
  if (process.platform === 'win32')
    return path.join(
      process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'),
      'factorio-companion'
    )
  return path.join(os.homedir(), '.cache', 'factorio-companion')
}

export type Settings = {
  factorioExe: string | null
  userDataDir: string
  appHome: string
  startupTimeoutMs: number
  port: number
  /** Override for achievements.dat (read-only). Null finds it in Steam's userdata folder. */
  achievementsDat: string | null
  /** Override for the folder with Steam's stats cache and schema (read-only). */
  steamStatsDir: string | null
  /** Save to load, by name. Null loads the newest save. */
  watchedSave: string | null
  /** Also follow the autosaves of the watched save's playthrough. */
  includeAutosaves: boolean
  /** Reload the copy whenever the watched save changes. When off, it stays until something asks for the latest save. */
  reloadOnSave: boolean
}

// Windows' "Copy as path" adds quotes.
const pathSetting = z
  .string()
  .transform((value) => value.trim().replaceAll('"', '') || null)
  .nullable()
  .default(null)

export const userSettingsSchema = z.object({
  factorio_exe: pathSetting,
  user_data_dir: pathSetting,
  watched_save: z
    .string()
    .transform((value) => value || null)
    .nullable()
    .default(null),
  include_autosaves: z.boolean().default(true),
  reload_on_save: z.boolean().default(true),
}) satisfies z.ZodType<UserSettings>

const userSettingsFile = (appHome: string) => path.join(appHome, 'settings.json')

/** The choices made on the Settings page, or the defaults when there are none. */
export function readUserSettings(appHome: string): UserSettings {
  const file = userSettingsFile(appHome)
  if (!fs.existsSync(file)) return userSettingsSchema.parse({})
  try {
    return userSettingsSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch (err) {
    console.error(`[factorio-companion] Ignoring ${file}: ${(err as Error).message}`)
    return userSettingsSchema.parse({})
  }
}

export function writeUserSettings(appHome: string, settings: UserSettings): void {
  fs.mkdirSync(appHome, { recursive: true })
  fs.writeFileSync(userSettingsFile(appHome), `${JSON.stringify(settings, null, 2)}\n`)
}

/** What the Settings page controls. Environment variables win over it. */
export function resolveUserSettings(saved: UserSettings) {
  return {
    factorioExe: process.env.FACTORIO_EXE || saved.factorio_exe || findFactorioExe(),
    userDataDir: process.env.FACTORIO_USER_DATA_DIR || saved.user_data_dir || defaultUserDataDir(),
    watchedSave: saved.watched_save,
    includeAutosaves: saved.include_autosaves,
    reloadOnSave: saved.reload_on_save,
  } satisfies Partial<Settings>
}

export function loadSettings(overrides: Partial<Settings> = {}): Settings {
  const appHome = overrides.appHome ?? process.env.FACTORIO_COMPANION_HOME ?? defaultAppHome()
  return {
    ...resolveUserSettings(readUserSettings(appHome)),
    appHome,
    startupTimeoutMs: Number(process.env.FACTORIO_COMPANION_STARTUP_TIMEOUT ?? 300) * 1000,
    port: Number(process.env.FACTORIO_COMPANION_PORT ?? 7323),
    achievementsDat: process.env.FACTORIO_ACHIEVEMENTS_DAT ?? null,
    steamStatsDir: process.env.STEAM_STATS_DIR ?? null,
    ...overrides,
  }
}

/** Version from package.json, which sits one level up both in the repo and in a release. */
export const APP_VERSION: string = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8')
).version

export const savesDir = (s: Settings) => path.join(s.userDataDir, 'saves')
export const modsDir = (s: Settings) => path.join(s.userDataDir, 'mods')
/** The install's `data` folder (base game and official expansion graphics/prototypes). */
export const factorioDataDir = (exe: string) => path.resolve(path.dirname(exe), '..', '..', 'data')

/** Copies a `.env` file (default: the repo root's) into `process.env`. Variables already set win, and empty values are skipped so their defaults apply. */
export function loadEnvFile(file = path.join(import.meta.dirname, '..', '.env')) {
  if (!fs.existsSync(file)) return
  for (const [name, value] of Object.entries(parseEnv(fs.readFileSync(file, 'utf8')))) {
    if (value !== '' && process.env[name] === undefined) process.env[name] = value
  }
}
