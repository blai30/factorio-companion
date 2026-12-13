// Turns achievement prototypes, save facts, achievements.dat, and Steam unlocks into a status per achievement.
import { datCounter, type DatRecord } from './achievements-dat.ts'
import type { AchievementText } from './locale.ts'
import {
  type Achievement,
  type AchievementsReport,
  type AchievementStatus,
  asArray,
  formatPlayTime,
  type LuaList,
} from './shared/types.ts'
import type { SteamUnlock } from './steam-stats.ts'

/** What `achievements.lua` returns per achievement. Fields are only set when the prototype has them. */
export type RawAchievementPrototype = {
  name: string
  type: string
  order: string
  amount?: number
  count?: number
  minimum_distance?: number
  /** Ticks. */
  within?: number
  objective_condition?: string
  limited_to_one_game?: boolean
  allowed_without_fight?: boolean
  research_all?: boolean
  /** Entity names. */
  dont_build?: LuaList<string>
  /** Science pack names. */
  dont_research?: LuaList<string>
  /** Science pack names. */
  research_with?: LuaList<string>
}

export type RawAchievementsReport = {
  prototypes: LuaList<RawAchievementPrototype>
  ticks_played: number
  /** Frozen while the copy is paused, unlike ticks_played. */
  tick: number
  finished: boolean
  finished_but_continuing: boolean
  rockets_launched: number
  /** Entities from any `dont_build` list that the force has built. */
  built: LuaList<string>
  /** Science packs used by at least one researched technology. */
  researched_packs: LuaList<string>
  /** Items from any `dont_research` list that an enabled, non-recycling recipe produces. */
  unlocked_items: LuaList<string>
  technologies: { researched: number; total: number }
  enemies: boolean
}

export type AchievementsInput = {
  raw: RawAchievementsReport
  dat: DatRecord[] | null
  steam: Map<string, SteamUnlock> | null
  /** The save already had console commands used before the app loaded it. */
  commandsUsed: boolean
  text: AchievementText
  sources: AchievementsReport['sources']
}

// Types whose dat record is a progress counter.
const COUNTER_TYPES = new Set([
  'build-entity-achievement',
  'combat-robot-count-achievement',
  'construct-with-robots-achievement',
  'create-platform-achievement',
  'deconstruct-with-robots-achievement',
  'deliver-by-robots-achievement',
  'deplete-resource-achievement',
  'destroy-cliff-achievement',
  'equip-armor-achievement',
  'group-attack-achievement',
  'kill-achievement',
  'module-transfer-achievement',
  'place-equipment-achievement',
  'produce-achievement',
  'produce-per-hour-achievement',
  'research-with-science-pack-achievement',
  'shoot-achievement',
  'train-path-achievement',
  'use-item-achievement',
])

// Types whose dat record existing means earned.
const RECORD_TYPES = new Set([
  'achievement',
  'complete-objective-achievement',
  'research-achievement',
])

// Per-game trackers that Lua can't read.
const TRACKER_TYPES = new Set([
  'dont-craft-manually-achievement',
  'dont-kill-manually-achievement',
  'dont-use-entity-in-energy-production-achievement',
])

const plain = (name: string) => name.replaceAll('-', ' ')

const targetOf = (prototype: RawAchievementPrototype) =>
  prototype.amount ?? prototype.count ?? prototype.minimum_distance

/** Why the save's objective can't fire again, or null when it hasn't been reached. */
function objectiveMet(
  prototype: RawAchievementPrototype,
  raw: RawAchievementsReport,
  packs: Set<string>
): string | null {
  switch (prototype.objective_condition) {
    case 'game-finished':
      return raw.finished || raw.finished_but_continuing ? 'Game has already been cleared' : null
    case 'rocket-launched':
      return raw.rockets_launched > 0 ? 'A rocket was already launched in this save' : null
    case 'late-research': {
      const pack = asArray(prototype.research_with).find((name) => packs.has(name))
      return pack ? `Already researched with ${plain(pack)}` : null
    }
    default:
      return null
  }
}

/** Why this save can't earn the achievement anymore, or null. */
export function ineligibleReason(
  prototype: RawAchievementPrototype,
  raw: RawAchievementsReport,
  commandsUsed: boolean
): string | null {
  if (commandsUsed) return 'Achievements are disabled in this save (console commands or map editor)'
  if (prototype.allowed_without_fight === false && !raw.enemies) return 'Needs enemies on the map'
  const packs = new Set(asArray(raw.researched_packs))
  const objective = objectiveMet(prototype, raw, packs)
  if (objective) return objective
  if (prototype.within !== undefined && raw.ticks_played > prototype.within)
    return `Play time ${formatPlayTime(raw.ticks_played)} is over the ${formatPlayTime(prototype.within)} limit`
  const built = new Set(asArray(raw.built))
  const forbidden = asArray(prototype.dont_build).find((name) => built.has(name))
  if (forbidden) return `Built ${plain(forbidden)}`
  if (prototype.type === 'dont-research-before-researching-achievement') {
    const pack = asArray(prototype.research_with).find((name) => packs.has(name))
    if (pack) return `Already researched with ${plain(pack)}`
    const unlockedItems = new Set(asArray(raw.unlocked_items))
    const item = asArray(prototype.dont_research).find((name) => unlockedItems.has(name))
    if (item) return `Unlocked ${plain(item)} first`
  }
  return null
}

/** Unlock state from the dat alone, for installs without Steam's cache. */
function unlockedFromDat(prototype: RawAchievementPrototype, record: DatRecord | undefined) {
  if (!record) return false
  if (RECORD_TYPES.has(prototype.type)) return true
  if (prototype.type === 'change-surface-achievement') return record.payload[0] === 1
  if (!COUNTER_TYPES.has(prototype.type)) return false
  // One-game counters hold an account-wide total in the dat, so it can't prove an unlock.
  if (prototype.limited_to_one_game) return false
  return (datCounter(record) ?? 0) >= (targetOf(prototype) ?? 1)
}

type Evaluation = Pick<Achievement, 'status' | 'unlocked_at' | 'progress' | 'reason' | 'note'>

function evaluate(
  prototype: RawAchievementPrototype,
  input: AchievementsInput,
  records: Map<string, DatRecord> | null
): Evaluation {
  const { raw } = input
  const record = records?.get(prototype.name)
  const steam = input.steam?.get(prototype.name)
  // Modded achievements are never in Steam's schema, so fall back to the dat.
  const unlocked = steam ? steam.unlocked : unlockedFromDat(prototype, record)
  if (unlocked)
    return { status: 'unlocked', ...(steam?.unlocked_at ? { unlocked_at: steam.unlocked_at } : {}) }

  const reason = ineligibleReason(prototype, raw, input.commandsUsed)
  if (reason) return { status: 'ineligible', reason }
  if (TRACKER_TYPES.has(prototype.type))
    return { status: 'unverifiable', reason: "This save's tracker isn't readable" }

  if (prototype.within !== undefined)
    return {
      status: 'in_progress',
      progress: { current: raw.ticks_played, target: prototype.within, unit: 'ticks' },
    }
  if (prototype.research_all)
    return {
      status: 'in_progress',
      progress: {
        current: raw.technologies.researched,
        target: raw.technologies.total,
        unit: 'count',
      },
    }
  const target = targetOf(prototype)
  if (
    records &&
    COUNTER_TYPES.has(prototype.type) &&
    !prototype.limited_to_one_game &&
    target !== undefined &&
    target > 1
  )
    return {
      status: 'in_progress',
      progress: { current: (record && datCounter(record)) ?? 0, target, unit: 'count' },
      note: 'Counts across all games',
    }
  return { status: 'eligible' }
}

export function buildAchievementsReport(input: AchievementsInput): AchievementsReport {
  const { raw, text } = input
  const records = input.dat ? new Map(input.dat.map((record) => [record.name, record])) : null
  const achievements = asArray(raw.prototypes)
    .toSorted(
      (left, right) => left.order.localeCompare(right.order) || left.name.localeCompare(right.name)
    )
    .map((prototype): Achievement => ({
      name: prototype.name,
      title: text.names[prototype.name] ?? prototype.name,
      description: text.descriptions[prototype.name] ?? '',
      type: prototype.type,
      ...evaluate(prototype, input, records),
    }))
  return {
    achievements,
    unlocked: achievements.filter((achievement) => achievement.status === 'unlocked').length,
    total: achievements.length,
    ticks_played: raw.ticks_played,
    commands_used: input.commandsUsed,
    finished: raw.finished || raw.finished_but_continuing,
    sources: input.sources,
  }
}

/** Keeps achievements with `status` whose internal name or title contains `name` (case-insensitive). */
export function filterAchievements(
  report: AchievementsReport,
  status?: AchievementStatus,
  name?: string
): AchievementsReport {
  const query = name?.toLowerCase()
  return {
    ...report,
    achievements: report.achievements.filter(
      (achievement) =>
        (!status || achievement.status === status) &&
        (!query ||
          achievement.name.toLowerCase().includes(query) ||
          achievement.title.toLowerCase().includes(query))
    ),
  }
}
