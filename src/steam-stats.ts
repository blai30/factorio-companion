// Reads Steam's local achievement cache (read-only): unlocked flags and unlock times per achievement.
// Format from the factorio-achievements skill's stats_cache.py.

export type KeyValue = string | number | KeyValues
export type KeyValues = { [key: string]: KeyValue }

export type SteamUnlock = { unlocked: boolean; unlocked_at: number | null }

/** Parses Valve's binary KeyValues format into nested objects. */
export function parseKeyValues(data: Uint8Array): KeyValues {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const decoder = new TextDecoder()
  let offset = 0
  const cstring = () => {
    const end = data.indexOf(0, offset)
    if (end < 0) throw new Error('Unterminated string in Steam stats file')
    const value = decoder.decode(data.subarray(offset, end))
    offset = end + 1
    return value
  }
  const readNode = (): KeyValues => {
    const result: KeyValues = {}
    while (offset < data.length) {
      const type = data[offset]!
      offset += 1
      if (type === 8 || type === 11) return result
      const key = cstring()
      if (type === 0) {
        result[key] = readNode()
      } else if (type === 1) {
        result[key] = cstring()
      } else if (type === 2 || type === 4 || type === 6) {
        result[key] = view.getInt32(offset, true)
        offset += 4
      } else if (type === 3) {
        result[key] = view.getFloat32(offset, true)
        offset += 4
      } else if (type === 7) {
        result[key] = Number(view.getBigUint64(offset, true))
        offset += 8
      } else {
        throw new Error(`Unknown KeyValues type ${type} at byte ${offset - 1}`)
      }
    }
    return result
  }
  return readNode()
}

const isNode = (value: KeyValue | undefined): value is KeyValues =>
  typeof value === 'object' && value !== null

/** The single root node's children. */
function rootOf(data: Uint8Array): KeyValues {
  const root = Object.values(parseKeyValues(data))[0]
  return isNode(root) ? root : {}
}

/** Achievement name to unlock state, from the user's cache and the game's schema. */
export function readSteamUnlocks(cache: Uint8Array, schema: Uint8Array): Map<string, SteamUnlock> {
  const unlocks = new Map<string, SteamUnlock>()
  const stats = rootOf(schema).stats
  const user = rootOf(cache)
  if (!isNode(stats)) return unlocks
  for (const [id, stat] of Object.entries(stats)) {
    if (!isNode(stat) || !isNode(stat.bits)) continue
    const userStat = user[id]
    const entry = isNode(userStat) ? userStat : {}
    const mask = typeof entry.data === 'number' ? entry.data : 0
    const times = isNode(entry.AchievementTimes) ? entry.AchievementTimes : {}
    for (const [bit, info] of Object.entries(stat.bits)) {
      if (!isNode(info) || typeof info.name !== 'string') continue
      const index = Number(bit)
      // An offset outside the 32-bit mask can't be read, so treat it as not unlocked.
      const readable = Number.isInteger(index) && index >= 0 && index < 32
      const unlocked = readable && ((mask >>> index) & 1) === 1
      const seconds = times[bit]
      unlocks.set(info.name, {
        unlocked,
        unlocked_at: unlocked && typeof seconds === 'number' && seconds > 0 ? seconds * 1000 : null,
      })
    }
  }
  return unlocks
}
