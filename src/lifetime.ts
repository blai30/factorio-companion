// Turns the lifetime probe's raw counters into totals, kill categories, and kills per weapon.
import {
  asArray,
  type LifetimeCount,
  type LifetimeFlow,
  type LifetimePollution,
  type LifetimeReport,
  type LifetimeTurret,
  type LuaList,
} from './shared/types.ts'

export type RawEntityCount = LifetimeCount & {
  /** Prototype type. Missing when a mod that added the entity was removed. */
  type?: string
}

/** What `lifetime.lua` returns. Counts include every quality. */
export type RawLifetimeReport = {
  tick: number
  flows: LuaList<LifetimeFlow>
  killed: LuaList<RawEntityCount>
  lost: LuaList<RawEntityCount>
  built: LuaList<RawEntityCount>
  mined: LuaList<RawEntityCount>
  turrets: LuaList<LifetimeTurret>
  trains: { count: number; kills: number }
  rockets_launched: number
  cargo: LuaList<LifetimeCount>
  /** Item names to list even when their counts are zero. */
  notable: LuaList<string>
  pollution: LuaList<LifetimePollution>
}

const TOP_TURRETS = 10

// Worms have the plain "turret" type. Player turrets have their own types.
const ENEMY_TYPES = new Set(['unit', 'spider-unit', 'segmented-unit', 'unit-spawner', 'turret'])
const NATURE_TYPES = new Set(['tree', 'plant', 'simple-entity', 'cliff', 'fish'])

const sum = (rows: { count: number }[]) => rows.reduce((total, row) => total + row.count, 0)

const ranked = (rows: LifetimeCount[]): LifetimeCount[] =>
  rows
    .map(({ name, count }) => ({ name, count }))
    .toSorted((left, right) => right.count - left.count || left.name.localeCompare(right.name))

function killCategory(type: string | undefined): keyof LifetimeReport['kills'] {
  if (type === undefined) return 'other'
  if (ENEMY_TYPES.has(type)) return 'enemies'
  if (type === 'asteroid') return 'asteroids'
  return NATURE_TYPES.has(type) ? 'nature' : 'other'
}

function buildWeapons(
  turrets: LifetimeTurret[],
  trains: RawLifetimeReport['trains'],
  kills: number
): LifetimeReport['weapons'] {
  const byName = Map.groupBy(turrets, (turret) => turret.name)
  const rows: LifetimeReport['weapons']['rows'] = [...byName].map(([name, group]) => ({
    name,
    placed: group.length,
    kills: group.reduce((total, turret) => total + turret.kills, 0),
    damage: group.reduce((total, turret) => total + turret.damage, 0),
  }))
  if (trains.kills > 0)
    rows.push({ name: 'locomotive', placed: trains.count, kills: trains.kills, damage: null })
  const attributed = rows.reduce((total, row) => total + row.kills, 0)
  return {
    rows: rows.toSorted((left, right) => right.kills - left.kills),
    unattributed: Math.max(0, kills - attributed),
    top_turrets: turrets
      .filter((turret) => turret.kills > 0)
      .toSorted((left, right) => right.kills - left.kills)
      .slice(0, TOP_TURRETS),
  }
}

function buildBuilding(built: RawEntityCount[], mined: RawEntityCount[]) {
  const rows = new Map(built.map(({ name, count }) => [name, { name, built: count, mined: 0 }]))
  for (const { name, count } of mined) {
    const row = rows.get(name)
    if (row) row.mined = count
    else rows.set(name, { name, built: 0, mined: count })
  }
  return [...rows.values()].toSorted(
    (left, right) => right.built - left.built || right.mined - left.mined
  )
}

export function buildLifetimeReport(raw: RawLifetimeReport): LifetimeReport {
  const flows = asArray(raw.flows).toSorted((left, right) => right.produced - left.produced)
  const items = new Map(flows.filter((row) => row.kind === 'item').map((row) => [row.name, row]))
  const byCategory = Map.groupBy(asArray(raw.killed), (row) => killCategory(row.type))
  const kills = {
    enemies: ranked(byCategory.get('enemies') ?? []),
    asteroids: ranked(byCategory.get('asteroids') ?? []),
    nature: ranked(byCategory.get('nature') ?? []),
    other: ranked(byCategory.get('other') ?? []),
  }
  const enemiesKilled = sum(kills.enemies)
  const asteroidsDestroyed = sum(kills.asteroids)
  const built = asArray(raw.built)
  const mined = asArray(raw.mined)
  const lost = ranked(asArray(raw.lost))
  return {
    ticks_played: raw.tick,
    totals: {
      items_produced: [...items.values()].reduce((total, row) => total + row.produced, 0),
      enemies_killed: enemiesKilled,
      asteroids_destroyed: asteroidsDestroyed,
      built: sum(built),
      mined: sum(mined),
      lost: sum(lost),
    },
    rockets: { launched: raw.rockets_launched, cargo: ranked(asArray(raw.cargo)) },
    flows,
    kills,
    weapons: buildWeapons(asArray(raw.turrets), raw.trains, enemiesKilled + asteroidsDestroyed),
    lost,
    building: buildBuilding(built, mined),
    notable: asArray(raw.notable).map(
      (name) => items.get(name) ?? { name, kind: 'item', produced: 0, used: 0 }
    ),
    pollution: asArray(raw.pollution),
  }
}

/** Cuts every list to `limit` rows, and keeps only `names` in the flows when given. */
export function trimLifetimeReport(
  report: LifetimeReport,
  limit: number,
  names?: string[]
): LifetimeReport {
  const wanted = names?.length ? new Set(names) : null
  return {
    ...report,
    rockets: { ...report.rockets, cargo: report.rockets.cargo.slice(0, limit) },
    flows: wanted
      ? report.flows.filter((row) => wanted.has(row.name))
      : report.flows.slice(0, limit),
    kills: {
      enemies: report.kills.enemies.slice(0, limit),
      asteroids: report.kills.asteroids.slice(0, limit),
      nature: report.kills.nature.slice(0, limit),
      other: report.kills.other.slice(0, limit),
    },
    lost: report.lost.slice(0, limit),
    building: report.building.slice(0, limit),
  }
}
