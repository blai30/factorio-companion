// Builds the defense and pollution view from the raw facts in defense.lua: what drives attacks, where to cut
// emissions, whether turrets are ready, what enemies destroyed, and where attacks landed.
import { round } from './quality.ts'
import {
  asArray,
  type AmmoCheck,
  type ArtilleryReport,
  type DefenseMap,
  type DefensePollution,
  type DefenseReport,
  type DefenseSurface,
  type DefenseWarning,
  type EnemyCounts,
  type EvidenceKind,
  type HotSpot,
  type LandMines,
  type LossRow,
  type LuaList,
  type ModulePollution,
  type ReductionAdvice,
  type SpidertronRow,
  type TurretState,
  type TurretSummary,
  type Windowed,
} from './shared/types.ts'

export type RawWindowed = { name: string } & Windowed
/** `type` is the entity prototype type, empty for proxies (tiles, trees). */
export type RawAbsorber = RawWindowed & { type: string }
export type RawLoss = RawWindowed & { buildable: boolean }
export type RawModule = { name: string; quality?: string; count: number }
export type RawStack = { name: string; quality: string; count: number }
/** One damage effect. `radius` is set for area damage. */
export type RawDamage = { amount: number; type: string; radius?: number }
export type RawResistance = { type: string; decrease: number; percent: number }
/** Enemy units alive on a surface with one name. */
export type RawUnit = {
  name: string
  count: number
  health: number
  resistances: LuaList<RawResistance>
}
export type RawTurret = {
  name: string
  /** `ammo-turret`, `electric-turret`, `fluid-turret`, `artillery-turret`, or `artillery-wagon`. */
  type: string
  x: number
  y: number
  status: string
  categories: LuaList<string>
  ammo: LuaList<RawStack>
  /** Ammo turrets and artillery with nothing loaded. */
  empty: boolean
  /** Base range, artillery only. */
  range?: number
}
export type RawSpidertron = {
  name: string
  x: number
  y: number
  categories: LuaList<string>
  ammo: LuaList<RawStack>
  auto_target: boolean
  equipment: LuaList<{ name: string; count: number }>
}
export type RawAmmo = {
  name: string
  category: string
  enabled: boolean
  cooldown: number
  damages: LuaList<RawDamage>
}
export type RawEvidence = { kind: EvidenceKind; name: string; x: number; y: number }
export type RawSpawner = { x: number; y: number; in_cloud: boolean }
/** Chunk coordinates (tile = chunk x 32). */
export type RawChunk = { x: number; y: number; value: number }

/** Emitting machines on one surface with the same entity, quality, recipe, and modules. */
export type RawEmitterGroup = {
  entity: string
  quality: string
  recipe?: string
  /** The recipe's crafting categories, empty without a recipe. */
  categories: LuaList<string>
  modules: LuaList<RawModule>
  count: number
  /** Modeled emissions per minute at full work, summed over the machines. */
  full_rate: number
  /** Raw consumption and pollution effects (modules and beacons), summed over the machines. */
  consumption_sum: number
  pollution_sum: number
  free_slots: number
  consumption_allowed: boolean
  /** Per machine at its quality, 0 for machines that don't craft. */
  crafting_speed: number
  positions: LuaList<string>
}

/** A crafting machine a player can build, with emissions per minute at full work per pollutant. */
export type RawMachine = {
  name: string
  categories: LuaList<string>
  crafting_speed: number
  rates: Record<string, number>
  researched: boolean
  /** Built-in productivity bonus (0.5 for +50%). */
  productivity: number
  /** Whether the machine burns fuel instead of using electricity. */
  burner: boolean
  tile_width: number
  tile_height: number
}

export type RawDefenseSurface = {
  name: string
  pollutant?: string
  evolution: number
  /** Enemy entity counts by prototype type. */
  enemies: Record<string, number>
  spawners: LuaList<RawSpawner>
  emitted: LuaList<RawWindowed>
  absorbed: LuaList<RawAbsorber>
  chunks: LuaList<RawChunk>
  turrets: LuaList<RawTurret>
  ammo: LuaList<RawAmmo>
  losses: LuaList<RawLoss>
  kills: Windowed
  evidence: LuaList<RawEvidence>
  groups: LuaList<RawEmitterGroup>
  /** Machines whose surface conditions allow them here. */
  placeable: LuaList<string>
  units: LuaList<RawUnit>
  spidertrons: LuaList<RawSpidertron>
  /** Research damage bonus per ammo category. */
  ammo_damage: Record<string, number>
  /** Research attack bonus per turret name. */
  turret_attack: Record<string, number>
  /** Damage of electric and fluid turrets per name. */
  turret_damage: Record<string, LuaList<RawDamage>>
  /** Damage of active defense equipment per name. */
  equipment_damage: Record<string, LuaList<RawDamage>>
  /** Land mines placed. */
  mines: number
}

export type RawDefenseReport = {
  /** Map tick (elapsed map time). */
  ticks: number
  surfaces: LuaList<RawDefenseSurface>
  /** Every planet name. */
  names: LuaList<string>
  /** A requested surface isn't a planet. */
  unknown: boolean
  pollution_enabled: boolean
  expansion_enabled: boolean
  /** The researched efficiency module that cuts consumption the most. */
  efficiency?: { name: string; consumption: number }
  machines: LuaList<RawMachine>
  artillery_range_modifier: number
  /** Every land mine prototype name. */
  mine_names: LuaList<string>
}

/** Game ticks in a minute. */
const TICKS_PER_MINUTE = 3600
/** Effects can't push a machine below 20% consumption or pollution. */
const EFFECT_FLOOR = 0.2
/** Minutes in each window. */
const MINUTES: Windowed = { one_hour: 60, ten_hours: 600, fifty_hours: 3000 }
const WINDOW_KEYS = ['one_hour', 'ten_hours', 'fifty_hours'] as const
/** The cloud is growing when emitted is more than this share above absorbed over 10 hours. */
export const GROWING_MARGIN = 0.05
/** A better machine has to cut emissions per item made by at least this share. */
const MIN_TIER_GAIN = 0.05
const TOP_EMITTERS = 10
const MAX_ADVICE = 15
const MAX_MODULE_POLLUTION = 10

export const NOTE =
  "Pollution is per minute, averaged over the last 1 h, 10 h, and 50 h (or the save's age when it is younger). Machine group emissions are estimates (each machine type's measured emissions split by modeled rate). Statuses are a snapshot at save time. Remnants of destroyed buildings expire, and older attacks may not show up."

export const gps = (x: number, y: number, surface: string) =>
  `[gps=${round(x, 1)},${round(y, 1)},${surface}]`

const factor = (effect: number) => Math.max(1 + effect, EFFECT_FLOOR)

export function enemyCounts(types: Record<string, number>): EnemyCounts {
  return {
    spawners: types['unit-spawner'] ?? 0,
    worms: types.turret ?? 0,
    units: (types.unit ?? 0) + (types['spider-unit'] ?? 0),
    demolishers: types['segmented-unit'] ?? 0,
  }
}

export const hasEnemies = (counts: EnemyCounts) =>
  counts.spawners + counts.worms + counts.units + counts.demolishers > 0

function sumWindowed(rows: Windowed[]): Windowed {
  const total: Windowed = { one_hour: 0, ten_hours: 0, fifty_hours: 0 }
  for (const row of rows) for (const key of WINDOW_KEYS) total[key] += row[key]
  return total
}

// A save younger than a window only has that much history to average over, but never less than a minute.
function perMinute(total: Windowed, elapsedMinutes: number): Windowed {
  const average = (key: keyof Windowed) =>
    round(total[key] / Math.max(Math.min(MINUTES[key], elapsedMinutes), 1), 1)
  return {
    one_hour: average('one_hour'),
    ten_hours: average('ten_hours'),
    fifty_hours: average('fifty_hours'),
  }
}

function absorberKind(row: RawAbsorber): keyof DefensePollution['absorbers'] {
  if (row.name === 'tile-proxy') return 'tiles'
  if (row.name.includes('tree')) return 'trees'
  if (row.type === 'unit-spawner') return 'spawners'
  return 'other'
}

export function buildPollution(
  raw: RawDefenseSurface,
  elapsedMinutes: number
): DefensePollution | null {
  if (!raw.pollutant) return null
  const emitted = asArray(raw.emitted)
  const absorbed = asArray(raw.absorbed)
  const emittedTotal = sumWindowed(emitted)
  const absorbedTotal = sumWindowed(absorbed)
  const hourly = emittedTotal.one_hour / MINUTES.one_hour
  const topEmitters = emitted
    .map((row) => {
      const perMin = row.one_hour / MINUTES.one_hour
      return {
        name: row.name,
        per_min: round(perMin, 1),
        share: hourly > 0 ? round(perMin / hourly, 3) : 0,
      }
    })
    .filter((row) => row.per_min > 0)
    .sort((left, right) => right.per_min - left.per_min || left.name.localeCompare(right.name))
    .slice(0, TOP_EMITTERS)
  const absorbers = { tiles: 0, trees: 0, spawners: 0, other: 0 }
  for (const row of absorbed) absorbers[absorberKind(row)] += row.one_hour / MINUTES.one_hour
  const spawners = asArray(raw.spawners)
  const chunks = asArray(raw.chunks)
  return {
    pollutant: raw.pollutant,
    emitted: perMinute(emittedTotal, elapsedMinutes),
    absorbed: perMinute(absorbedTotal, elapsedMinutes),
    growing: emittedTotal.ten_hours > absorbedTotal.ten_hours * (1 + GROWING_MARGIN),
    top_emitters: topEmitters,
    absorbers: {
      tiles: round(absorbers.tiles, 1),
      trees: round(absorbers.trees, 1),
      spawners: round(absorbers.spawners, 1),
      other: round(absorbers.other, 1),
    },
    spawners: spawners.length,
    spawners_in_cloud: spawners.filter((spawner) => spawner.in_cloud).length,
    chunks: chunks.length,
    max_chunk: round(
      chunks.reduce((max, chunk) => Math.max(max, chunk.value), 0),
      1
    ),
  }
}

/** Splits each entity's measured emissions (last hour) across its groups by modeled full rate. Per minute. */
export function groupEmissions(groups: RawEmitterGroup[], emitted: RawWindowed[]): number[] {
  const measured = new Map(emitted.map((row) => [row.name, row.one_hour / MINUTES.one_hour]))
  const modeled = new Map<string, number>()
  for (const group of groups) {
    modeled.set(group.entity, (modeled.get(group.entity) ?? 0) + group.full_rate)
  }
  return groups.map((group) => {
    const total = modeled.get(group.entity) ?? 0
    return total > 0 ? ((measured.get(group.entity) ?? 0) * group.full_rate) / total : 0
  })
}

const qualityPrefix = (quality: string) => (quality === 'normal' ? '' : `${quality} `)

/** "10 assembling-machine-2 on iron-gear-wheel" */
function groupLabel(group: RawEmitterGroup) {
  const recipe = group.recipe ? ` on ${group.recipe}` : ''
  return `${group.count} ${qualityPrefix(group.quality)}${group.entity}${recipe}`
}

/** "2x speed-module-2, 2x uncommon productivity-module" */
function modulesText(modules: RawModule[]) {
  return modules
    .map((module) => `${module.count}x ${qualityPrefix(module.quality ?? 'normal')}${module.name}`)
    .join(', ')
}

/** The researched machine that crafts the group's recipe with the lowest emissions per item made. */
function tierTarget(
  group: RawEmitterGroup,
  machines: RawMachine[],
  placeable: Set<string>,
  pollutant: string
): { machine: RawMachine; current: RawMachine; ratio: number } | null {
  const categories = asArray(group.categories)
  const current = machines.find((machine) => machine.name === group.entity)
  if (!current || categories.length === 0 || group.crafting_speed <= 0) return null
  const currentPerItem =
    (current.rates[pollutant] ?? 0) / (group.crafting_speed * (1 + current.productivity))
  if (currentPerItem <= 0) return null
  let best: { machine: RawMachine; perItem: number } | null = null
  for (const machine of machines) {
    if (machine.name === group.entity || !machine.researched || machine.crafting_speed <= 0)
      continue
    if (!placeable.has(machine.name)) continue
    // Never trade electricity for fuel.
    if (machine.burner && !current.burner) continue
    if (!asArray(machine.categories).some((category) => categories.includes(category))) continue
    const perItem =
      (machine.rates[pollutant] ?? 0) / (machine.crafting_speed * (1 + machine.productivity))
    if (!best || perItem < best.perItem) best = { machine, perItem }
  }
  if (!best || best.perItem > currentPerItem * (1 - MIN_TIER_GAIN)) return null
  return { machine: best.machine, current, ratio: best.perItem / currentPerItem }
}

export function buildAdvice(
  raw: RawDefenseSurface,
  machines: RawMachine[],
  efficiency: RawDefenseReport['efficiency']
): { advice: ReductionAdvice[]; module_pollution: ModulePollution[] } {
  const pollutant = raw.pollutant
  if (!pollutant) return { advice: [], module_pollution: [] }
  const groups = asArray(raw.groups)
  const estimates = groupEmissions(groups, asArray(raw.emitted))
  const placeable = new Set(asArray(raw.placeable))
  const advice: ReductionAdvice[] = []
  const modulePollution: ModulePollution[] = []
  groups.forEach((group, index) => {
    const emissions = estimates[index] ?? 0
    if (emissions <= 0) return
    const consumption = group.consumption_sum / group.count
    const pollution = group.pollution_sum / group.count
    const base = {
      entity: group.entity,
      quality: group.quality,
      recipe: group.recipe ?? null,
      machines: group.count,
      emissions_per_min: round(emissions, 1),
      positions: asArray(group.positions),
    }
    const label = groupLabel(group)
    if (efficiency && group.free_slots > 0 && group.consumption_allowed) {
      const slots = group.free_slots / group.count
      const after = factor(consumption + slots * efficiency.consumption)
      const saving = emissions * (1 - after / factor(consumption))
      if (saving > 0) {
        advice.push({
          ...base,
          kind: 'efficiency',
          saving_per_min: round(saving, 1),
          message: `Put ${efficiency.name} in the ${group.free_slots} free module ${group.free_slots === 1 ? 'slot' : 'slots'} of ${label}`,
        })
      }
    }
    const multiplier = factor(consumption) * factor(pollution)
    if (multiplier > 1) {
      modulePollution.push({
        ...base,
        modules_text: modulesText(asArray(group.modules)) || 'beacons only',
        added_per_min: round(emissions * (1 - 1 / multiplier), 1),
      })
    }
    const tier = tierTarget(group, machines, placeable, pollutant)
    if (tier) {
      const { machine, current } = tier
      const sizeDiffers =
        machine.tile_width !== current.tile_width || machine.tile_height !== current.tile_height
      const size = sizeDiffers
        ? ` (${machine.tile_width}x${machine.tile_height} instead of ${current.tile_width}x${current.tile_height})`
        : ''
      advice.push({
        ...base,
        kind: 'machine_tier',
        saving_per_min: round(emissions * (1 - tier.ratio), 1),
        message: `Replace ${label} with ${machine.name}${size}`,
      })
    }
  })
  return {
    advice: advice
      .sort((left, right) => right.saving_per_min - left.saving_per_min)
      .slice(0, MAX_ADVICE),
    module_pollution: modulePollution
      .sort((left, right) => right.added_per_min - left.added_per_min)
      .slice(0, MAX_MODULE_POLLUTION),
  }
}

/** Better ammo has to kill the planet's enemies at least this many times faster. */
export const MIN_AMMO_GAIN = 1.25
/** Area ammo at least this fast per target (relative to the fastest option, loaded or best candidate) is listed as hitting groups. */
export const AREA_MIN_SPEED = 0.5
/** Warn when the enemies resist a damage type by this share or more on average. */
export const RESISTED_SHARE = 0.5
export const MAX_POSITIONS = 3

/** A turret or spidertron that fires ammo, with what it has loaded. */
export type AmmoHolder = {
  name: string
  categories: string[]
  loaded: string
  /** Research attack bonus of the turret, 0 for spidertrons. */
  turret_attack: number
  x: number
  y: number
}

export type AmmoContext = {
  ammo: RawAmmo[]
  units: RawUnit[]
  /** Research damage bonus per ammo category. */
  ammo_damage: Record<string, number>
}

/** A turret or equipment that deals damage, and where it is. */
export type DamageSource = {
  name: string
  count: number
  damages: RawDamage[]
  positions: string[]
}

/** Damage one hit deals after a resistance (the game's formula). */
export function hitDamage(amount: number, resistance?: RawResistance): number {
  const decrease = resistance?.decrease ?? 0
  const percent = resistance?.percent ?? 0
  const afterFlat = amount - decrease >= 1 ? amount - decrease : 1 / (2 + decrease - amount)
  return afterFlat * (1 - percent)
}

/**
 * Time to deal every enemy's health (count x max health) with one damage profile: shots x cooldown.
 * Infinite without damage or when the profile can't hurt one of the enemies.
 */
export function killTime(
  damages: RawDamage[],
  multiplier: number,
  cooldown: number,
  units: RawUnit[]
): number {
  if (damages.length === 0) return Infinity
  let shots = 0
  for (const unit of units) {
    const resistances = asArray(unit.resistances)
    const hit = damages.reduce(
      (sum, damage) =>
        sum +
        hitDamage(
          damage.amount * multiplier,
          resistances.find((resistance) => resistance.type === damage.type)
        ),
      0
    )
    shots += hit > 0 ? (unit.count * unit.health) / hit : Infinity
  }
  return shots * cooldown
}

/** The ammo with the most items in a stack list. */
export function mainAmmo(stacks: RawStack[]): string | undefined {
  return stacks.reduce<RawStack | undefined>(
    (top, stack) => (!top || stack.count > top.count ? stack : top),
    undefined
  )?.name
}

const areaRadius = (item: RawAmmo) =>
  asArray(item.damages).reduce((max, damage) => Math.max(max, damage.radius ?? 0), 0)

/**
 * Loaded ammo against the best researched ammo the holder can fire. Enemies the loaded ammo can't hurt are
 * left out, and every ammo is timed against the rest. Null without enemy units or damage.
 */
export function ammoVerdict(
  holder: AmmoHolder,
  context: AmmoContext
): Pick<AmmoCheck, 'best' | 'gain' | 'area'> | null {
  const loaded = context.ammo.find((item) => item.name === holder.loaded)
  if (!loaded) return null
  const timeAgainst = (item: RawAmmo, units: RawUnit[]) =>
    killTime(
      asArray(item.damages),
      (1 + (context.ammo_damage[item.category] ?? 0)) * (1 + holder.turret_attack),
      item.cooldown,
      units
    )
  const units = context.units.filter((unit) => Number.isFinite(timeAgainst(loaded, [unit])))
  if (units.length === 0) return null
  const timeOf = (item: RawAmmo) => timeAgainst(item, units)
  const loadedTime = timeOf(loaded)
  // Area ammo is never replaced by single-target ammo, whose per-target time can't value the area.
  const loadedIsArea = areaRadius(loaded) > 0
  let best: { name: string; time: number } | null = null
  let fastest = loadedTime
  const areaCandidates: { name: string; radius: number; time: number }[] = []
  for (const item of context.ammo) {
    if (item.name === loaded.name || !item.enabled || !holder.categories.includes(item.category))
      continue
    const time = timeOf(item)
    if (!Number.isFinite(time)) continue
    fastest = Math.min(fastest, time)
    const radius = areaRadius(item)
    if (radius > 0) areaCandidates.push({ name: item.name, radius, time })
    if (loadedIsArea && radius === 0) continue
    if (!best || time < best.time) best = { name: item.name, time }
  }
  const area = areaCandidates
    .filter((candidate) => fastest / candidate.time >= AREA_MIN_SPEED)
    .map((candidate) => `${candidate.name} (radius ${candidate.radius})`)
  const gain = best ? loadedTime / best.time : 1
  return best && gain >= MIN_AMMO_GAIN
    ? { best: best.name, gain: round(gain, 2), area }
    : { best: null, gain: 1, area }
}

/** Groups holders by name and loaded ammo, with a verdict per group. */
export function buildAmmoChecks(
  holders: AmmoHolder[],
  context: AmmoContext,
  surface: string
): AmmoCheck[] {
  const groups = new Map<string, AmmoHolder[]>()
  for (const holder of holders) {
    const key = `${holder.name}|${holder.loaded}`
    const members = groups.get(key)
    if (members) members.push(holder)
    else groups.set(key, [holder])
  }
  const checks: AmmoCheck[] = []
  for (const members of groups.values()) {
    const first = members[0]!
    const verdict = ammoVerdict(first, context)
    if (!verdict) continue
    checks.push({
      holder: first.name,
      count: members.length,
      loaded: first.loaded,
      ...verdict,
      positions: members.slice(0, MAX_POSITIONS).map((member) => gps(member.x, member.y, surface)),
    })
  }
  return checks.sort(
    (left, right) =>
      right.count - left.count ||
      left.holder.localeCompare(right.holder) ||
      left.loaded.localeCompare(right.loaded)
  )
}

export function weakAmmoWarnings(checks: AmmoCheck[]): DefenseWarning[] {
  return checks
    .filter((check) => check.best !== null)
    .map((check): DefenseWarning => ({
      kind: 'weak_ammo',
      count: check.count,
      message: `${check.count} ${check.holder} ${check.count === 1 ? 'holds' : 'hold'} ${check.loaded}: ${check.best} kills the enemies here ${check.gain}x faster`,
      positions: check.positions,
    }))
}

/** Percent resistance of the enemy mix to a damage type, weighted by count x max health. */
export function resistedShare(type: string, units: RawUnit[]): number {
  let total = 0
  let resisted = 0
  for (const unit of units) {
    const weight = unit.count * unit.health
    const resistance = asArray(unit.resistances).find((entry) => entry.type === type)
    total += weight
    resisted += weight * (resistance?.percent ?? 0)
  }
  return total > 0 ? resisted / total : 0
}

export function resistedWarnings(sources: DamageSource[], units: RawUnit[]): DefenseWarning[] {
  const warnings: DefenseWarning[] = []
  for (const source of sources) {
    for (const type of new Set(source.damages.map((damage) => damage.type))) {
      const share = resistedShare(type, units)
      if (share < RESISTED_SHARE) continue
      warnings.push({
        kind: 'resisted',
        count: source.count,
        message: `Enemies here resist ${source.name} damage (${type}) by ${Math.round(share * 100)}% on average`,
        positions: source.positions,
      })
    }
  }
  return warnings
}

const DISABLED_STATUSES = new Set([
  'disabled',
  'disabled_by_control_behavior',
  'disabled_by_script',
  'frozen',
  'marked_for_deconstruction',
])
const AMMO_HOLDERS = new Set(['ammo-turret', 'artillery-turret', 'artillery-wagon'])
const ARTILLERY = new Set(['artillery-turret', 'artillery-wagon'])
/** Hot spot grid cell size in tiles. */
const CELL = 64
const CHUNK = 32
const MIN_SPOT_RADIUS = 16
const MAX_HOT_SPOTS = 20

export type AssessedTurret = { turret: RawTurret; state: TurretState }
export type SpotPoint = {
  x: number
  y: number
  kind: EvidenceKind | 'empty_turret' | 'unpowered_turret'
}

function baseState(turret: RawTurret): TurretState {
  if (AMMO_HOLDERS.has(turret.type) && turret.empty) return 'empty'
  if (turret.status === 'no_power' || turret.status === 'low_power') return 'no_power'
  if (turret.status === 'no_input_fluid' || turret.status === 'low_input_fluid') return 'no_fluid'
  if (turret.status === 'no_ammo') return 'empty'
  if (DISABLED_STATUSES.has(turret.status)) return 'other'
  return 'ok'
}

/** A state per turret. Ready turrets in an ammo check with a better ammo are `weak_ammo`. */
export function assessTurrets(turrets: RawTurret[], checks: AmmoCheck[]): AssessedTurret[] {
  const weak = new Set(
    checks.filter((check) => check.best !== null).map((check) => `${check.holder}|${check.loaded}`)
  )
  return turrets.map((turret): AssessedTurret => {
    const state = baseState(turret)
    const loaded = mainAmmo(asArray(turret.ammo))
    if (state === 'ok' && loaded && weak.has(`${turret.name}|${loaded}`)) {
      return { turret, state: 'weak_ammo' }
    }
    return { turret, state }
  })
}

/** "1 turret has no ammo", "4 turrets have no ammo" */
const countText = (count: number, noun: string, singular: string, plural: string) =>
  count === 1 ? `1 ${noun} ${singular}` : `${count} ${noun}s ${plural}`

export function buildWarnings(assessed: AssessedTurret[], surface: string): DefenseWarning[] {
  const warnings: DefenseWarning[] = []
  const add = (kind: DefenseWarning['kind'], message: (entries: AssessedTurret[]) => string) => {
    const entries = assessed.filter((entry) => entry.state === kind)
    if (entries.length === 0) return
    warnings.push({
      kind,
      count: entries.length,
      message: message(entries),
      positions: entries
        .slice(0, MAX_POSITIONS)
        .map(({ turret }) => gps(turret.x, turret.y, surface)),
    })
  }
  add('empty', (entries) => countText(entries.length, 'turret', 'has no ammo', 'have no ammo'))
  add('no_power', (entries) =>
    countText(entries.length, 'turret', 'has no or low power', 'have no or low power')
  )
  add('no_fluid', (entries) => countText(entries.length, 'turret', 'has no fluid', 'have no fluid'))
  return warnings
}

export function spidertronRows(spidertrons: RawSpidertron[], surface: string): SpidertronRow[] {
  return spidertrons.map((spidertron) => ({
    gps: gps(spidertron.x, spidertron.y, surface),
    name: spidertron.name,
    ammo: asArray(spidertron.ammo),
    auto_target: spidertron.auto_target,
    equipment: asArray(spidertron.equipment),
  }))
}

export function spidertronWarnings(rows: SpidertronRow[]): DefenseWarning[] {
  const warnings: DefenseWarning[] = []
  const add = (kind: DefenseWarning['kind'], entries: SpidertronRow[], message: string) => {
    if (entries.length === 0) return
    warnings.push({
      kind,
      count: entries.length,
      message,
      positions: entries.slice(0, MAX_POSITIONS).map((row) => row.gps),
    })
  }
  const empty = rows.filter((row) => row.ammo.length === 0)
  add('spider_no_ammo', empty, countText(empty.length, 'spidertron', 'has no ammo', 'have no ammo'))
  const manual = rows.filter((row) => !row.auto_target)
  add(
    'spider_manual',
    manual,
    countText(
      manual.length,
      'spidertron',
      'only fires with a driver (auto-targeting is off)',
      'only fire with a driver (auto-targeting is off)'
    )
  )
  return warnings
}

export function buildArtillery(
  turrets: RawTurret[],
  spawners: RawSpawner[],
  rangeModifier: number
): ArtilleryReport | null {
  const artillery = turrets.filter((turret) => ARTILLERY.has(turret.type))
  if (artillery.length === 0) return null
  const shells: ArtilleryReport['shells'] = []
  for (const piece of artillery) {
    for (const stack of asArray(piece.ammo)) {
      const existing = shells.find(
        (entry) => entry.name === stack.name && entry.quality === stack.quality
      )
      if (existing) existing.count += stack.count
      else shells.push({ ...stack })
    }
  }
  const reach = (piece: RawTurret) => (piece.range ?? 0) * (1 + rangeModifier)
  const inRange = spawners.filter((spawner) =>
    artillery.some((piece) => Math.hypot(spawner.x - piece.x, spawner.y - piece.y) <= reach(piece))
  )
  return {
    turrets: artillery.filter((piece) => piece.type === 'artillery-turret').length,
    wagons: artillery.filter((piece) => piece.type === 'artillery-wagon').length,
    empty: artillery.filter((piece) => piece.empty).length,
    shells: shells.sort((left, right) => right.count - left.count),
    range: round(
      artillery.reduce((max, piece) => Math.max(max, reach(piece)), 0),
      1
    ),
    spawners: spawners.length,
    spawners_in_range: inRange.length,
  }
}

export function buildLandMines(
  placed: number,
  mineNames: string[],
  losses: RawLoss[],
  evidence: RawEvidence[]
): LandMines | null {
  const names = new Set(mineNames)
  const lost: Windowed = { one_hour: 0, ten_hours: 0, fifty_hours: 0 }
  for (const row of losses) {
    if (!names.has(row.name)) continue
    lost.one_hour += row.one_hour
    lost.ten_hours += row.ten_hours
    lost.fifty_hours += row.fifty_hours
  }
  if (placed === 0 && lost.fifty_hours === 0) return null
  return {
    placed,
    lost: {
      one_hour: Math.round(lost.one_hour),
      ten_hours: Math.round(lost.ten_hours),
      fifty_hours: Math.round(lost.fifty_hours),
    },
    ghosts: evidence.filter((point) => point.kind === 'ghost' && names.has(point.name)).length,
  }
}

export function summarizeTurrets(assessed: AssessedTurret[]): TurretSummary[] {
  const byName = new Map<string, TurretSummary>()
  for (const { turret, state } of assessed) {
    let summary = byName.get(turret.name)
    if (!summary) {
      summary = { name: turret.name, count: 0, states: {}, ammo: [] }
      byName.set(turret.name, summary)
    }
    summary.count += 1
    summary.states[state] = (summary.states[state] ?? 0) + 1
    for (const stack of asArray(turret.ammo)) {
      const existing = summary.ammo.find(
        (entry) => entry.name === stack.name && entry.quality === stack.quality
      )
      if (existing) existing.count += stack.count
      else summary.ammo.push({ ...stack })
    }
  }
  const summaries = [...byName.values()]
  for (const summary of summaries) {
    summary.ammo.sort(
      (left, right) => right.count - left.count || left.name.localeCompare(right.name)
    )
  }
  return summaries.sort(
    (left, right) => right.count - left.count || left.name.localeCompare(right.name)
  )
}

export function buildLosses(rows: RawLoss[]): LossRow[] {
  return rows
    .filter((row) => row.buildable)
    .map((row) => ({
      name: row.name,
      one_hour: Math.round(row.one_hour),
      ten_hours: Math.round(row.ten_hours),
      fifty_hours: Math.round(row.fifty_hours),
    }))
    .filter((row) => row.one_hour + row.ten_hours + row.fifty_hours > 0)
    .sort(
      (left, right) =>
        right.ten_hours - left.ten_hours ||
        right.fifty_hours - left.fifty_hours ||
        left.name.localeCompare(right.name)
    )
}

function toHotSpot(members: SpotPoint[], spawners: RawSpawner[], surface: string): HotSpot {
  const count = (kind: SpotPoint['kind']) => members.filter((point) => point.kind === kind).length
  const anchors = members.filter((point) => point.kind !== 'ghost')
  const x = anchors.reduce((sum, point) => sum + point.x, 0) / anchors.length
  const y = anchors.reduce((sum, point) => sum + point.y, 0) / anchors.length
  const farthest = anchors.reduce(
    (max, point) => Math.max(max, Math.hypot(point.x - x, point.y - y)),
    0
  )
  const nearest = spawners.reduce(
    (min, spawner) => Math.min(min, Math.hypot(spawner.x - x, spawner.y - y)),
    Infinity
  )
  const remnants = count('remnant')
  const damaged = count('damaged')
  return {
    gps: gps(x, y, surface),
    x: round(x, 1),
    y: round(y, 1),
    radius: Math.max(MIN_SPOT_RADIUS, Math.round(farthest)),
    remnants,
    damaged,
    ghosts: remnants + damaged > 0 ? count('ghost') : 0,
    empty_turrets: count('empty_turret'),
    unpowered_turrets: count('unpowered_turret'),
    nearest_spawner: spawners.length > 0 ? Math.round(nearest) : null,
  }
}

/**
 * Hot spots on a 64-tile grid, densest first: each takes the untaken cell with the most non-ghost points
 * plus its untaken neighbors (one step, no chaining). Cells with only ghosts never start or join a spot.
 */
export function buildHotSpots(
  points: SpotPoint[],
  spawners: RawSpawner[],
  surface: string
): HotSpot[] {
  const cellKey = (cellX: number, cellY: number) => `${cellX},${cellY}`
  const cells = new Map<string, { cellX: number; cellY: number; points: SpotPoint[] }>()
  for (const point of points) {
    const cellX = Math.floor(point.x / CELL)
    const cellY = Math.floor(point.y / CELL)
    const key = cellKey(cellX, cellY)
    const cell = cells.get(key)
    if (cell) cell.points.push(point)
    else cells.set(key, { cellX, cellY, points: [point] })
  }
  const weight = (cell: { points: SpotPoint[] }) =>
    cell.points.filter((point) => point.kind !== 'ghost').length
  const seeds = [...cells.values()]
    .filter((cell) => weight(cell) > 0)
    .sort(
      (left, right) =>
        weight(right) - weight(left) || left.cellY - right.cellY || left.cellX - right.cellX
    )
  const taken = new Set<string>()
  const spots: HotSpot[] = []
  for (const anchor of seeds) {
    const anchorKey = cellKey(anchor.cellX, anchor.cellY)
    if (taken.has(anchorKey)) continue
    const members: SpotPoint[] = []
    for (let offsetX = -1; offsetX <= 1; offsetX++) {
      for (let offsetY = -1; offsetY <= 1; offsetY++) {
        const key = cellKey(anchor.cellX + offsetX, anchor.cellY + offsetY)
        const cell = cells.get(key)
        if (!cell || taken.has(key) || weight(cell) === 0) continue
        taken.add(key)
        members.push(...cell.points)
      }
    }
    spots.push(toHotSpot(members, spawners, surface))
  }
  return spots
    .sort(
      (left, right) =>
        right.remnants + right.damaged - (left.remnants + left.damaged) ||
        right.empty_turrets +
          right.unpowered_turrets -
          (left.empty_turrets + left.unpowered_turrets)
    )
    .slice(0, MAX_HOT_SPOTS)
}

export function buildMap(
  chunks: RawChunk[],
  turrets: DefenseMap['turrets'],
  evidence: RawEvidence[],
  spawners: RawSpawner[]
): DefenseMap | null {
  const xs: number[] = []
  const ys: number[] = []
  for (const chunk of chunks) {
    xs.push(chunk.x * CHUNK, (chunk.x + 1) * CHUNK)
    ys.push(chunk.y * CHUNK, (chunk.y + 1) * CHUNK)
  }
  for (const point of [...turrets, ...evidence]) {
    xs.push(point.x)
    ys.push(point.y)
  }
  if (xs.length === 0) {
    for (const spawner of spawners) {
      xs.push(spawner.x)
      ys.push(spawner.y)
    }
  }
  if (xs.length === 0) return null
  const minX = xs.reduce((min, value) => Math.min(min, value)) - CHUNK
  const maxX = xs.reduce((max, value) => Math.max(max, value)) + CHUNK
  const minY = ys.reduce((min, value) => Math.min(min, value)) - CHUNK
  const maxY = ys.reduce((max, value) => Math.max(max, value)) + CHUNK
  return {
    center: { x: round((minX + maxX) / 2, 1), y: round((minY + maxY) / 2, 1) },
    radius: round(Math.max(maxX - minX, maxY - minY) / 2, 1),
    chunks: chunks.map((chunk) => ({ x: chunk.x * CHUNK, y: chunk.y * CHUNK, value: chunk.value })),
    turrets,
    evidence: evidence.map(({ x, y, kind, name }) => ({ x, y, kind, name })),
    spawners: spawners.filter(
      (spawner) => spawner.x >= minX && spawner.x <= maxX && spawner.y >= minY && spawner.y <= maxY
    ),
  }
}

/** Turrets and spidertrons with ammo loaded, for the ammo checks. */
function ammoHolders(
  raw: RawDefenseSurface,
  turrets: RawTurret[],
  spidertrons: RawSpidertron[]
): AmmoHolder[] {
  const holders: AmmoHolder[] = []
  for (const turret of turrets) {
    const loaded = mainAmmo(asArray(turret.ammo))
    if (turret.type !== 'ammo-turret' || !loaded) continue
    holders.push({
      name: turret.name,
      categories: asArray(turret.categories),
      loaded,
      turret_attack: raw.turret_attack[turret.name] ?? 0,
      x: turret.x,
      y: turret.y,
    })
  }
  for (const spidertron of spidertrons) {
    const loaded = mainAmmo(asArray(spidertron.ammo))
    if (!loaded) continue
    holders.push({
      name: spidertron.name,
      categories: asArray(spidertron.categories),
      loaded,
      turret_attack: 0,
      x: spidertron.x,
      y: spidertron.y,
    })
  }
  return holders
}

/** Electric and fluid turrets and spidertron defense equipment, with their damage, for resisted damage. */
function damageSources(
  raw: RawDefenseSurface,
  turrets: RawTurret[],
  spidertrons: RawSpidertron[]
): DamageSource[] {
  const sources: DamageSource[] = []
  for (const [name, damages] of Object.entries(raw.turret_damage)) {
    const placed = turrets.filter((turret) => turret.name === name)
    if (placed.length === 0) continue
    sources.push({
      name,
      count: placed.length,
      damages: asArray(damages),
      positions: placed.slice(0, MAX_POSITIONS).map((turret) => gps(turret.x, turret.y, raw.name)),
    })
  }
  for (const [name, damages] of Object.entries(raw.equipment_damage)) {
    const carriers = spidertrons.filter((spidertron) =>
      asArray(spidertron.equipment).some((equipment) => equipment.name === name)
    )
    if (carriers.length === 0) continue
    sources.push({
      name,
      count: carriers.length,
      damages: asArray(damages),
      positions: carriers
        .slice(0, MAX_POSITIONS)
        .map((spidertron) => gps(spidertron.x, spidertron.y, raw.name)),
    })
  }
  return sources
}

function buildSurface(
  raw: RawDefenseSurface,
  report: RawDefenseReport,
  machines: RawMachine[]
): DefenseSurface {
  const enemies = enemyCounts(raw.enemies)
  const armed = hasEnemies(enemies)
  const spawners = asArray(raw.spawners)
  const turrets = armed ? asArray(raw.turrets) : []
  const spidertrons = armed ? asArray(raw.spidertrons) : []
  const units = asArray(raw.units)
  const context: AmmoContext = { ammo: asArray(raw.ammo), units, ammo_damage: raw.ammo_damage }
  const checks = buildAmmoChecks(ammoHolders(raw, turrets, spidertrons), context, raw.name)
  const assessed = assessTurrets(turrets, checks)
  const spidertronList = spidertronRows(spidertrons, raw.name)
  const evidence = armed ? asArray(raw.evidence) : []
  const points: SpotPoint[] = [
    ...evidence.map(({ x, y, kind }) => ({ x, y, kind })),
    ...assessed
      .filter(({ state }) => state === 'empty' || state === 'no_power')
      .map(({ turret, state }): SpotPoint => ({
        x: turret.x,
        y: turret.y,
        kind: state === 'empty' ? 'empty_turret' : 'unpowered_turret',
      })),
  ]
  const mapTurrets = assessed.map(({ turret, state }) => ({
    x: turret.x,
    y: turret.y,
    name: turret.name,
    state,
  }))
  const { advice, module_pollution } = buildAdvice(raw, machines, report.efficiency)
  const losses = armed ? asArray(raw.losses) : []
  return {
    surface: raw.name,
    evolution: round(raw.evolution, 3),
    enemies,
    pollution: buildPollution(raw, report.ticks / TICKS_PER_MINUTE),
    advice,
    module_pollution,
    turrets: summarizeTurrets(assessed),
    ammo: checks,
    spidertrons: spidertronList,
    artillery: buildArtillery(turrets, spawners, report.artillery_range_modifier),
    land_mines: armed
      ? buildLandMines(raw.mines, asArray(report.mine_names), losses, evidence)
      : null,
    warnings: [
      ...buildWarnings(assessed, raw.name),
      ...weakAmmoWarnings(checks),
      ...resistedWarnings(damageSources(raw, turrets, spidertrons), units),
      ...spidertronWarnings(spidertronList),
    ],
    losses: buildLosses(losses),
    kills: {
      one_hour: armed ? Math.round(raw.kills.one_hour) : 0,
      ten_hours: armed ? Math.round(raw.kills.ten_hours) : 0,
      fifty_hours: armed ? Math.round(raw.kills.fifty_hours) : 0,
    },
    hot_spots: buildHotSpots(points, spawners, raw.name),
    map: buildMap(raw.pollutant ? asArray(raw.chunks) : [], mapTurrets, evidence, spawners),
  }
}

export function buildDefenseReport(raw: RawDefenseReport): DefenseReport {
  const machines = asArray(raw.machines)
  const surfaces = asArray(raw.surfaces)
    .map((surface) => buildSurface(surface, raw, machines))
    .filter((surface) => hasEnemies(surface.enemies) || surface.pollution !== null)
  return {
    surfaces,
    pollution_enabled: raw.pollution_enabled,
    expansion_enabled: raw.expansion_enabled,
    note: NOTE,
  }
}
