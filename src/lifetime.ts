// Turns the lifetime probe's raw counters into totals, kill categories, kills per weapon, and recycled items.
import {
  asArray,
  type LifetimeCount,
  type LifetimeFlow,
  type LifetimeName,
  type LifetimePollution,
  type LifetimeReport,
  type LifetimeTurret,
  type LuaList,
} from './shared/types.ts'

export type RawEntityCount = LifetimeCount & {
  /** Prototype type. Missing when a mod that added the entity was removed. */
  type?: string
}

type RawFlow = LifetimeName & { produced?: number; used?: number }

/** What `lifetime.lua` returns, with one row per name and quality. Counts that never happened are missing. */
export type RawLifetimeReport = {
  tick: number
  items: LuaList<RawFlow>
  fluids: LuaList<RawFlow>
  killed: LuaList<RawEntityCount>
  lost: LuaList<RawEntityCount>
  building: LuaList<LifetimeName & { built?: number; mined?: number }>
  turrets: LuaList<LifetimeTurret>
  /** Land mines standing now. */
  land_mines: number
  trains: { count: number; kills: number }
  /** Standing recyclers by the item they're recycling now, with their lifetime crafts. `bonus`: the recipe has researched productivity. */
  recyclers: LuaList<{ name: string; machines: number; crafts: number; bonus: boolean }>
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

const sumOf = <Row>(rows: Row[], value: (row: Row) => number) =>
  rows.reduce((total, row) => total + value(row), 0)

const countOf = (rows: LifetimeCount[]) => sumOf(rows, (row) => row.count)

/** Only the name and quality. Normal quality is left out. */
const identity = ({ name, quality }: LifetimeName): LifetimeName =>
  quality ? { name, quality } : { name }

const ranked = (rows: LifetimeCount[]): LifetimeCount[] =>
  rows
    .map((row) => ({ ...identity(row), count: row.count }))
    .toSorted((left, right) => right.count - left.count || left.name.localeCompare(right.name))

const toFlows = (rows: LuaList<RawFlow>, kind: LifetimeFlow['kind']): LifetimeFlow[] =>
  asArray(rows).map((row) => ({
    ...identity(row),
    kind,
    produced: row.produced ?? 0,
    used: row.used ?? 0,
  }))

function killCategory(type: string | undefined): keyof LifetimeReport['kills'] {
  if (type === undefined) return 'other'
  if (ENEMY_TYPES.has(type)) return 'enemies'
  if (type === 'asteroid') return 'asteroids'
  return NATURE_TYPES.has(type) ? 'nature' : 'other'
}

function buildWeapons(
  raw: RawLifetimeReport,
  kills: number,
  exploded: number,
  minesLost: number
): LifetimeReport['weapons'] {
  const turrets = asArray(raw.turrets)
  const groups = Map.groupBy(turrets, (turret) => `${turret.name}@${turret.quality}`)
  const rows: LifetimeReport['weapons']['rows'] = [...groups.values()].map((group) => ({
    ...identity(group[0]!),
    placed: group.length,
    kills: sumOf(group, (turret) => turret.kills),
    damage: sumOf(group, (turret) => turret.damage),
  }))
  if (raw.trains.kills > 0)
    rows.push({
      name: 'locomotive',
      placed: raw.trains.count,
      kills: raw.trains.kills,
      damage: null,
    })
  return {
    rows: rows.toSorted((left, right) => right.kills - left.kills),
    land_mines:
      raw.land_mines + minesLost > 0
        ? { placed: raw.land_mines, exploded, destroyed: Math.max(0, minesLost - exploded) }
        : null,
    unattributed: Math.max(0, kills - sumOf(rows, (row) => row.kills)),
    top_turrets: turrets
      .filter((turret) => turret.kills > 0)
      .toSorted((left, right) => right.kills - left.kills)
      .slice(0, TOP_TURRETS),
  }
}

/** Every recycling recipe takes one item per craft. */
function buildRecycled(raw: RawLifetimeReport, items: LifetimeFlow[]): LifetimeReport['recycled'] {
  const used = Map.groupBy(items, (row) => row.name)
  let earlier = 0
  const rows = asArray(raw.recyclers).map(({ name, machines, crafts, bonus }) => {
    // A recycler can't have taken more of an item than was ever used.
    const count = Math.min(
      crafts,
      sumOf(used.get(name) ?? [], (row) => row.used)
    )
    // With a productivity bonus, the extra crafts can be free ones that took no item.
    if (!bonus) earlier += crafts - count
    return { name, machines, count }
  })
  return { rows: rows.toSorted((left, right) => right.count - left.count), earlier }
}

export function buildLifetimeReport(raw: RawLifetimeReport): LifetimeReport {
  const items = toFlows(raw.items, 'item')
  // An exploding mine counts as killed by its own force. It isn't something the player killed.
  const mines = asArray(raw.killed).filter((row) => row.type === 'land-mine')
  const targets = asArray(raw.killed).filter((row) => row.type !== 'land-mine')
  const byCategory = Map.groupBy(targets, (row) => killCategory(row.type))
  const kills = {
    enemies: ranked(byCategory.get('enemies') ?? []),
    asteroids: ranked(byCategory.get('asteroids') ?? []),
    nature: ranked(byCategory.get('nature') ?? []),
    other: ranked(byCategory.get('other') ?? []),
  }
  const enemiesKilled = countOf(kills.enemies)
  const asteroidsDestroyed = countOf(kills.asteroids)
  const lost = asArray(raw.lost)
  const entitiesLost = lost.filter((row) => row.type !== 'character')
  const building = asArray(raw.building)
    .map((row) => ({ ...identity(row), built: row.built ?? 0, mined: row.mined ?? 0 }))
    .toSorted((left, right) => right.built - left.built || right.mined - left.mined)
  const recycled = buildRecycled(raw, items)
  return {
    ticks_played: raw.tick,
    totals: {
      items_produced: sumOf(items, (row) => row.produced),
      items_recycled: countOf(recycled.rows) + recycled.earlier,
      enemies_killed: enemiesKilled,
      asteroids_destroyed: asteroidsDestroyed,
      player_deaths: countOf(lost.filter((row) => row.type === 'character')),
      built: sumOf(building, (row) => row.built),
      mined: sumOf(building, (row) => row.mined),
      lost: countOf(entitiesLost),
    },
    rockets: { launched: raw.rockets_launched, cargo: ranked(asArray(raw.cargo)) },
    flows: [...items, ...toFlows(raw.fluids, 'fluid')].toSorted(
      (left, right) => right.produced - left.produced
    ),
    recycled,
    kills,
    weapons: buildWeapons(
      raw,
      enemiesKilled + asteroidsDestroyed,
      countOf(mines),
      countOf(lost.filter((row) => row.type === 'land-mine'))
    ),
    lost: ranked(entitiesLost),
    building,
    notable: asArray(raw.notable).flatMap((name): LifetimeFlow[] => {
      const rows = items.filter((row) => row.name === name)
      return rows.length > 0 ? rows : [{ name, kind: 'item', produced: 0, used: 0 }]
    }),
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
    recycled: { ...report.recycled, rows: report.recycled.rows.slice(0, limit) },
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
