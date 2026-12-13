// Finds and reads (never writes) the player's achievements.dat and Steam's achievement cache.
import fs from 'node:fs'
import path from 'node:path'

import { type DatRecord, parseAchievementsDat } from './achievements-dat.ts'
import { modsDir, type Settings, steamRoot } from './config.ts'
import type { AchievementSource } from './shared/types.ts'
import { readSteamUnlocks, type SteamUnlock } from './steam-stats.ts'

const APP_ID = '427520'
// Official mods don't switch Factorio to achievements-modded.dat.
const OFFICIAL_MODS = new Set([
  'base',
  'core',
  'space-age',
  'quality',
  'elevated-rails',
  'recycler',
])

/** The 32-bit account id of the most recent login in Steam's loginusers.vdf, or null. */
export function mostRecentAccount(vdf: string): string | null {
  const users = [...vdf.matchAll(/"(\d{17})"\s*\{([^}]*)\}/g)]
  const user = users.find((match) => /"MostRecent"\s+"1"/i.test(match[2] ?? '')) ?? users[0]
  return user?.[1] ? String(BigInt(user[1]) & 0xffffffffn) : null
}

/** Whether mod-list.json enables a mod that isn't official. */
export function usesModdedAchievements(modListJson: string): boolean {
  const list = JSON.parse(modListJson) as { mods?: { name: string; enabled: boolean }[] }
  return (list.mods ?? []).some((mod) => mod.enabled && !OFFICIAL_MODS.has(mod.name))
}

export type AccountPaths = { dat: string | null; statsDir: string | null; account: string | null }

export function accountPaths(settings: Settings): AccountPaths {
  const root = steamRoot()
  let account: string | null = null
  if (root) {
    try {
      account = mostRecentAccount(
        fs.readFileSync(path.join(root, 'config', 'loginusers.vdf'), 'utf8')
      )
    } catch {
      // No Steam login yet.
    }
  }
  let modded = false
  try {
    modded = usesModdedAchievements(
      fs.readFileSync(path.join(modsDir(settings), 'mod-list.json'), 'utf8')
    )
  } catch {
    // No mod list: no mods.
  }
  const file = modded ? 'achievements-modded.dat' : 'achievements.dat'
  return {
    dat:
      settings.achievementsDat ??
      (root && account ? path.join(root, 'userdata', account, APP_ID, 'remote', file) : null),
    statsDir: settings.steamStatsDir ?? (root ? path.join(root, 'appcache', 'stats') : null),
    account,
  }
}

/** Steam's cache and schema for Factorio in `dir`. Prefers the account's cache when several accounts played. */
export function statsFiles(dir: string, account: string | null) {
  const pattern = new RegExp(`^UserGameStats_\\d+_${APP_ID}\\.bin$`)
  const caches = fs.readdirSync(dir).filter((name) => pattern.test(name))
  const cacheFile = account
    ? caches.find((name) => name === `UserGameStats_${account}_${APP_ID}.bin`)
    : caches[0]
  return {
    cache: cacheFile ? path.join(dir, cacheFile) : null,
    schema: path.join(dir, `UserGameStatsSchema_${APP_ID}.bin`),
  }
}

// Parsed files keyed by their paths, reused until a file's modified time changes.
const cache = new Map<string, { stamp: string; value: unknown }>()

function readCached<T>(files: string[], parse: (...data: Uint8Array[]) => T) {
  const times = files.map((file) => fs.statSync(file).mtimeMs)
  const key = files.join('|')
  const stamp = times.join('/')
  const hit = cache.get(key)
  if (hit?.stamp !== stamp) {
    cache.set(key, { stamp, value: parse(...files.map((file) => fs.readFileSync(file))) })
  }
  return { value: cache.get(key)!.value as T, modified: Math.max(...times) }
}

export type AccountData = {
  dat: DatRecord[] | null
  steam: Map<string, SteamUnlock> | null
  sources: { dat: AchievementSource; steam: AchievementSource }
}

export function readAccount(paths: AccountPaths): AccountData {
  const result: AccountData = {
    dat: null,
    steam: null,
    sources: { dat: { path: paths.dat, modified: null }, steam: { path: null, modified: null } },
  }
  if (!paths.dat) {
    result.sources.dat.error = 'Steam login not found'
  } else {
    try {
      const read = readCached([paths.dat], parseAchievementsDat)
      result.dat = read.value
      result.sources.dat.modified = read.modified
    } catch (err) {
      result.sources.dat.error = (err as Error).message
    }
  }
  if (!paths.statsDir) {
    result.sources.steam.error = 'Steam not found'
  } else {
    try {
      const files = statsFiles(paths.statsDir, paths.account)
      if (!files.cache) throw new Error(`No Factorio stats cache in ${paths.statsDir}`)
      result.sources.steam.path = files.cache
      const read = readCached([files.cache, files.schema], (cacheData, schemaData) =>
        readSteamUnlocks(cacheData!, schemaData!)
      )
      result.steam = read.value
      result.sources.steam.modified = read.modified
    } catch (err) {
      result.sources.steam.error = (err as Error).message
    }
  }
  return result
}
