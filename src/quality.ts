// Builds the quality overview from the raw facts in quality.lua: quality sources, upcycling loops, and quality stock.
import {
  asArray,
  classifyProducers,
  type LuaList,
  type ProducerState,
  type QualityLoop,
  type QualityLoopStall,
  type QualityLoopTier,
  type QualityReport,
  type QualityRule,
  type QualityShare,
  type QualitySource,
  type QualityStock,
  type QualityStockRow,
  type QualityUpgrade,
  type QualityUpgradeTarget,
} from './shared/types.ts'

export type RawRate = { name: string; type: string; per_min: number }
export type RawAmount = { name: string; type: string; amount: number }
export type RawCount = {
  name: string
  quality: string
  count: number
  /** Up to 3 gps of machines (or machines holding the module) with this name and quality. */
  positions?: LuaList<string>
}

/** Machines on one surface and recipe at one recipe quality (the tier they work on). */
export type RawGroup = {
  surface: string
  kind: 'crafting' | 'mining'
  recipe: string
  tier: string
  recycler: boolean
  count: number
  statuses: Record<string, number>
  /** Effective quality chance, 0 when the recipe blocks quality. Averaged over the machines by crafts. */
  quality: number
  productivity: number
  outputs: LuaList<RawRate>
  inputs: LuaList<RawRate>
  /** Per craft, without productivity. */
  ingredients: LuaList<RawAmount>
  products: LuaList<RawAmount>
  machines: LuaList<RawCount>
  modules: LuaList<RawCount>
  positions: LuaList<string>
}

export type RawFlow = {
  surface: string
  name: string
  quality: string
  produced_per_min: number
  consumed_per_min: number
  /** Lifetime produced. Only read for uncommon+, 0 for normal. */
  lifetime: number
}

export type RawStock = { surface: string; name: string; quality: string; count: number }

export type RawWasted = {
  surface: string
  machine: string
  recipe: string
  count: number
  positions: LuaList<string>
}

export type RawQualityReport = {
  rules: LuaList<QualityRule>
  groups: LuaList<RawGroup>
  flows: LuaList<RawFlow>
  /** Uncommon+ in logistic network storage and player inventories. */
  held: LuaList<RawStock>
  /** Uncommon+ entities and the modules inside them. */
  placed: LuaList<RawStock>
  wasted: LuaList<RawWasted>
  /** Crafting speed per quality, for crafting machines with uncommon+ held. */
  crafting_speeds: Record<string, Record<string, number>>
  /** Module effects per quality, for modules with uncommon+ held. */
  module_effects: Record<string, Record<string, Record<string, number>>>
  surfaces: LuaList<string>
  window: string
}

/** One tier of a loop as the yield sees it. */
export type YieldTier = {
  quality: string
  craft_chance: number
  productivity: number
  recycle_chance: number
}

export const round = (value: number, places: number) =>
  Math.round(value * 10 ** places) / 10 ** places

/** Qualities from normal up through every unlocked next quality. */
export function ladder(rules: QualityRule[]): QualityRule[] {
  const byName = new Map(rules.map((rule) => [rule.name, rule]))
  const list: QualityRule[] = []
  let current = byName.get('normal')
  while (current) {
    list.push(current)
    const next = current.next === undefined ? undefined : byName.get(current.next)
    current = next?.unlocked ? next : undefined
  }
  return list
}

/** Level of a quality by name, 0 when unknown. */
const qualityLevel = (rules: QualityRule[]) => (quality: string) =>
  rules.find((rule) => rule.name === quality)?.level ?? 0

/** The best quality reachable from normal through unlocked qualities. */
export function topQuality(rules: QualityRule[]): string {
  return ladder(rules).at(-1)?.name ?? 'normal'
}

/** Output share per quality for an input at `tier` with quality `chance`, capped at the best unlocked quality. */
export function qualityDistribution(
  rules: QualityRule[],
  tier: string,
  chance: number
): QualityShare[] {
  const byName = new Map(rules.map((rule) => [rule.name, rule]))
  const start = byName.get(tier)
  if (!start) return [{ quality: tier, share: 1 }]
  let current: QualityRule = start
  let reach = Math.min(1, Math.max(0, chance * current.next_probability))
  const shares = [{ quality: current.name, share: 1 - reach }]
  while (reach > 0) {
    const next = current.next === undefined ? undefined : byName.get(current.next)
    if (!next?.unlocked) {
      shares.at(-1)!.share += reach
      break
    }
    shares.push({ quality: next.name, share: reach * (1 - next.chain_probability) })
    reach *= next.chain_probability
    current = next
  }
  return shares
}

/**
 * Expected top-quality items per normal item worth of input to an upcycling loop. Each tier crafts its ingredients and
 * recycles items that aren't top quality, and `ratio` is the share of an item recycling returns (in item equivalents).
 * Top-quality ingredients count as the items they'd craft. A self-recycling loop is crafting with no chance. Null when
 * a tier returns as much as it takes on every pass. `tiers` must be the qualities from normal up to the best unlocked
 * one, in order (as `ladder(rules)` gives them).
 */
export function loopYield(rules: QualityRule[], tiers: YieldTier[], ratio: number): number | null {
  const top = tiers.length - 1
  if (top < 0) return 0
  const index = new Map(tiers.map((tier, i) => [tier.quality, i]))
  const spread = (i: number, chance: number) =>
    qualityDistribution(rules, tiers[i]!.quality, chance).map((share) => ({
      at: index.get(share.quality) ?? top,
      share: share.share,
    }))
  // Ingredients (in item equivalents) and items waiting at each tier.
  const units: number[] = tiers.map((_, i) => (i === 0 ? 1 : 0))
  const items: number[] = tiers.map(() => 0)
  for (let i = 0; i < top; i++) {
    const tier = tiers[i]!
    const crafted = spread(i, tier.craft_chance)
    const recycled = spread(i, tier.recycle_chance)
    const stayCrafted = crafted.find((entry) => entry.at === i)?.share ?? 0
    const stayRecycled = recycled.find((entry) => entry.at === i)?.share ?? 0
    // Items that arrived from lower tiers are recycled here first.
    for (const { at, share } of recycled)
      units[at] = (units[at] ?? 0) + (items[i] ?? 0) * ratio * share
    const made = 1 + tier.productivity
    // Crafting and recycling repeat at this tier until everything moves up or is lost.
    const repeat = made * stayCrafted * ratio * stayRecycled
    if (repeat >= 1) return null
    const crafts = (units[i] ?? 0) / (1 - repeat)
    const recycledHere = crafts * made * stayCrafted
    for (const { at, share } of crafted) {
      if (at > i) items[at] = (items[at] ?? 0) + crafts * made * share
    }
    for (const { at, share } of recycled) {
      if (at > i) units[at] = (units[at] ?? 0) + recycledHere * ratio * share
    }
  }
  return (items[top] ?? 0) + (units[top] ?? 0) * (1 + tiers[top]!.productivity)
}

/** "7x electromagnetic-plant@uncommon, 2x electromagnetic-plant", most first. */
export function countsText(counts: RawCount[]): string {
  return [...counts]
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
    .map(
      (entry) =>
        `${entry.count}x ${entry.name}${entry.quality === 'normal' ? '' : `@${entry.quality}`}`
    )
    .join(', ')
}

export type FlowIndex = {
  at: (surface: string, name: string, quality: string) => RawFlow | undefined
  /** Produced per minute over every quality. */
  produced: (surface: string, name: string) => number
}

export function flowIndex(flows: RawFlow[]): FlowIndex {
  const byKey = new Map(flows.map((flow) => [`${flow.surface}|${flow.name}|${flow.quality}`, flow]))
  const totals = new Map<string, number>()
  for (const flow of flows) {
    const key = `${flow.surface}|${flow.name}`
    totals.set(key, (totals.get(key) ?? 0) + flow.produced_per_min)
  }
  return {
    at: (surface, name, quality) => byKey.get(`${surface}|${name}|${quality}`),
    produced: (surface, name) => totals.get(`${surface}|${name}`) ?? 0,
  }
}

export function buildSources(
  rules: QualityRule[],
  groups: RawGroup[],
  flows: FlowIndex,
  inLoops: Set<RawGroup>
): QualitySource[] {
  const levelOf = qualityLevel(rules)
  return groups
    .filter((group) => group.quality > 0 && !inLoops.has(group))
    .map((group) => {
      const distribution = qualityDistribution(rules, group.tier, group.quality)
      const stay = distribution.find((share) => share.quality === group.tier)?.share ?? 1
      const outputs = asArray(group.outputs).filter((output) => output.type === 'item')
      const total = outputs.reduce((sum, output) => sum + output.per_min, 0)
      const measured = rules
        .filter((rule) => rule.level > levelOf(group.tier))
        .map((rule) => {
          const found = outputs.map((output) => flows.at(group.surface, output.name, rule.name))
          return {
            quality: rule.name,
            per_min: round(
              found.reduce((sum, entry) => sum + (entry?.produced_per_min ?? 0), 0),
              2
            ),
            lifetime: found.reduce((sum, entry) => sum + (entry?.lifetime ?? 0), 0),
          }
        })
        .filter((entry) => entry.per_min > 0 || entry.lifetime > 0)
      return {
        surface: group.surface,
        recipe: group.recipe,
        tier: group.tier,
        machines: group.count,
        machine_text: countsText(asArray(group.machines)),
        modules_text: countsText(asArray(group.modules)),
        chance: round(group.quality, 4),
        distribution: distribution.map((share) => ({
          quality: share.quality,
          share: round(share.share, 6),
        })),
        expected_per_min: round(total * (1 - stay), 2),
        measured,
        positions: asArray(group.positions),
      }
    })
    .sort((left, right) => right.expected_per_min - left.expected_per_min)
}

/** Machine groups of one loop: recyclers on the item's recycling recipe and the machines crafting it. */
type LoopGroups = {
  surface: string
  item: string
  kind: QualityLoop['kind']
  crafters: RawGroup[]
  recyclers: RawGroup[]
}

/** Loops found by recipe: a recycler with quality plus machines crafting its item, or a self-recycling recipe. */
export function findLoops(groups: RawGroup[]): LoopGroups[] {
  const loops = new Map<string, LoopGroups>()
  for (const group of groups) {
    const key = `${group.surface}|${group.recipe}`
    if (!group.recycler || group.quality <= 0 || loops.has(key)) continue
    const item = asArray(group.ingredients)[0]?.name
    if (item === undefined) continue
    const products = asArray(group.products)
    const self = products.length === 1 && products[0]!.name === item
    const recyclers = groups.filter(
      (other) => other.recycler && other.surface === group.surface && other.recipe === group.recipe
    )
    // Only crafters whose recipe the recycling reverses: one with an ingredient among the recycler's products.
    const crafters = self
      ? []
      : groups.filter(
          (other) =>
            !other.recycler &&
            other.kind === 'crafting' &&
            other.surface === group.surface &&
            asArray(other.products).some((product) => product.name === item) &&
            asArray(other.ingredients).some(
              (ingredient) =>
                ingredient.type === 'item' &&
                products.some((product) => product.name === ingredient.name)
            )
        )
    if (!self && crafters.length === 0) continue
    loops.set(key, {
      surface: group.surface,
      item,
      kind: self ? 'self_recycle' : 'craft_recycle',
      crafters,
      recyclers,
    })
  }
  return [...loops.values()]
}

/** Share of an item that recycling returns, in item equivalents (0.25 in vanilla). */
export function returnRatio(loop: LoopGroups): number {
  const recycler = loop.recyclers[0]!
  const recycled = asArray(recycler.ingredients)[0]?.amount ?? 1
  const returned = asArray(recycler.products)
  if (loop.kind === 'self_recycle') return (returned[0]?.amount ?? 0) / recycled
  for (const crafter of loop.crafters) {
    const made =
      asArray(crafter.products).find((product) => product.name === loop.item)?.amount ?? 1
    for (const ingredient of asArray(crafter.ingredients)) {
      const back = returned.find((product) => product.name === ingredient.name)
      if (back && ingredient.amount > 0) return back.amount / recycled / (ingredient.amount / made)
    }
  }
  return 0
}

const sumCounts = (groups: RawGroup[]) => groups.reduce((sum, group) => sum + group.count, 0)

// Count-weighted average of a group field.
function weighted(groups: RawGroup[], pick: (group: RawGroup) => number): number {
  const count = sumCounts(groups)
  return count === 0 ? 0 : groups.reduce((sum, group) => sum + pick(group) * group.count, 0) / count
}

function sumStatuses(groups: RawGroup[]): Record<string, number> {
  const statuses: Record<string, number> = {}
  for (const group of groups) {
    for (const [status, count] of Object.entries(group.statuses)) {
      statuses[status] = (statuses[status] ?? 0) + count
    }
  }
  return statuses
}

/** Held counts by surface, item, and quality. */
export function stockIndex(stock: RawStock[]) {
  const counts = new Map<string, number>()
  for (const entry of stock) {
    const key = `${entry.surface}|${entry.name}|${entry.quality}`
    counts.set(key, (counts.get(key) ?? 0) + entry.count)
  }
  return (surface: string, name: string, quality: string) =>
    counts.get(`${surface}|${name}|${quality}`) ?? 0
}

// Statuses only: flows can't be split per tier and machine.
function loopStall(
  loop: LoopGroups,
  row: QualityLoopTier,
  index: number,
  top: number,
  present: boolean
): QualityLoopStall | undefined {
  if (loop.kind === 'self_recycle') return undefined
  if (index < top && present && row.crafters === 0) {
    return {
      kind: 'missing',
      message: `No machine crafts ${loop.item} from ${row.quality} ingredients on ${loop.surface}. They pile up`,
    }
  }
  if (row.crafters === 0) return undefined
  const state = classifyProducers(0, 0, row.statuses)
  const machines = `The ${row.quality} machines for ${loop.item} on ${loop.surface}`
  if (state === 'power') return { kind: 'no_power', message: `${machines} are out of power` }
  if (state === 'backed_up') {
    return {
      kind: 'backed_up',
      message: `${machines} are backed up (their output isn't taken away)`,
    }
  }
  if (state === 'starved' && index === 0) {
    return { kind: 'starved', message: `${machines} are starved of ingredients` }
  }
  return undefined
}

function recyclerStall(loop: LoopGroups, statuses: Record<string, number>) {
  const state = classifyProducers(0, 0, statuses)
  const machines = `The recyclers for ${loop.item} on ${loop.surface}`
  if (state === 'power') {
    return { kind: 'no_power', message: `${machines} are out of power` } as const
  }
  if (state === 'backed_up') {
    return {
      kind: 'backed_up',
      message: `${machines} are backed up (their output isn't taken away)`,
    } as const
  }
  return undefined
}

export function buildLoop(
  rules: QualityRule[],
  loop: LoopGroups,
  flows: FlowIndex,
  held: (surface: string, name: string, quality: string) => number
): QualityLoop {
  const qualities = ladder(rules)
  const top = qualities.length - 1
  const names = [
    ...new Set([
      loop.item,
      ...loop.crafters.flatMap((crafter) =>
        asArray(crafter.ingredients)
          .filter((ingredient) => ingredient.type === 'item')
          .map((ingredient) => ingredient.name)
      ),
    ]),
  ]
  // A recycler takes any quality, so the whole bank serves every tier.
  const recyclerChance = round(
    weighted(loop.recyclers, (group) => group.quality),
    4
  )
  const recyclerStatuses = sumStatuses(loop.recyclers)
  let craft = { chance: 0, productivity: 0 }
  const tiers = qualities.map((rule, i): QualityLoopTier => {
    const crafters = loop.crafters.filter((group) => group.tier === rule.name)
    // A tier without crafters uses the setup of the nearest tier below.
    if (crafters.length > 0) {
      craft = {
        chance: weighted(crafters, (group) => group.quality),
        productivity: weighted(crafters, (group) => group.productivity),
      }
    }
    const row: QualityLoopTier = {
      quality: rule.name,
      crafters: sumCounts(crafters),
      statuses: sumStatuses(crafters),
      craft_chance: round(craft.chance, 4),
      productivity: round(craft.productivity, 4),
      items: names.map((name) => {
        const found = flows.at(loop.surface, name, rule.name)
        return {
          name,
          produced_per_min: found?.produced_per_min ?? 0,
          consumed_per_min: found?.consumed_per_min ?? 0,
        }
      }),
    }
    // Ingredients (not the item) piling up at a tier with no crafter.
    const present = names
      .filter((name) => name !== loop.item)
      .some(
        (name) =>
          (flows.at(loop.surface, name, rule.name)?.produced_per_min ?? 0) > 0 ||
          held(loop.surface, name, rule.name) > 0
      )
    const stall = loopStall(loop, row, i, top, present)
    return stall ? { ...row, stall } : row
  })
  const value = loopYield(
    rules,
    tiers.map((tier) => ({
      quality: tier.quality,
      craft_chance: tier.craft_chance,
      productivity: tier.productivity,
      recycle_chance: recyclerChance,
    })),
    returnRatio(loop)
  )
  const best = qualities[top]?.name ?? 'normal'
  const stall = recyclerStall(loop, recyclerStatuses)
  return {
    surface: loop.surface,
    item: loop.item,
    kind: loop.kind,
    top: best,
    tiers,
    recyclers: {
      count: sumCounts(loop.recyclers),
      statuses: recyclerStatuses,
      chance: recyclerChance,
    },
    ...(stall && { recycler_stall: stall }),
    yield: value === null ? null : round(value, 6),
    top_per_min: names
      .map((name) => ({ name, per_min: flows.at(loop.surface, name, best)?.produced_per_min ?? 0 }))
      .filter((entry) => entry.per_min > 0),
    positions: [...loop.crafters, ...loop.recyclers]
      .flatMap((group) => asArray(group.positions))
      .slice(0, 3),
  }
}

const MAX_TARGETS = 3

type GroupState = { state: ProducerState; utilization: number }

/** How busy each group is: its surface's production of its main product against every group making it there. */
function groupStates(groups: RawGroup[], flows: FlowIndex): Map<RawGroup, GroupState> {
  // The recipe's first item product, or the first item output for drills.
  const mainProduct = (group: RawGroup) => {
    const outputs = asArray(group.outputs).filter((output) => output.type === 'item')
    const product = asArray(group.products).find((entry) => entry.type === 'item')
    return outputs.find((output) => output.name === product?.name) ?? outputs[0]
  }
  const capacity = new Map<string, number>()
  for (const group of groups) {
    const product = mainProduct(group)
    if (!product) continue
    const key = `${group.surface}|${product.name}`
    capacity.set(key, (capacity.get(key) ?? 0) + product.per_min)
  }
  return new Map(
    groups.map((group): [RawGroup, GroupState] => {
      const product = mainProduct(group)
      const total = product ? (capacity.get(`${group.surface}|${product.name}`) ?? 0) : 0
      const produced = product ? flows.produced(group.surface, product.name) : 0
      return [
        group,
        {
          state: classifyProducers(produced, total, group.statuses),
          utilization: total > 0 ? round(produced / total, 2) : 0,
        },
      ]
    })
  )
}

const percent = (value: number) => `${value > 0 ? '+' : ''}${round(value * 100, 1)}%`

/** Effects that change between two module qualities, eg. "speed +30% to +48%". */
export function effectGain(from: Record<string, number>, to: Record<string, number>): string {
  return [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .sort()
    .filter((key) => (from[key] ?? 0) !== (to[key] ?? 0))
    .map((key) => `${key} ${percent(from[key] ?? 0)} to ${percent(to[key] ?? 0)}`)
    .join(', ')
}

// The most used first, then the most to replace.
const byGain = (left: QualityUpgradeTarget, right: QualityUpgradeTarget) =>
  right.utilization - left.utilization || right.replace - left.replace

function buildStock(
  raw: RawQualityReport,
  rules: QualityRule[],
  groups: RawGroup[],
  flows: FlowIndex,
  held: RawStock[],
  placed: RawStock[],
  wasted: RawWasted[]
): QualityStock {
  const levelOf = qualityLevel(rules)
  const rows = new Map<string, QualityStockRow>()
  const rowFor = (name: string, quality: string) => {
    const key = `${name}@${quality}`
    let row = rows.get(key)
    if (!row) {
      row = { name, quality, held: 0, placed: 0, held_on: {} }
      rows.set(key, row)
    }
    return row
  }
  for (const entry of held) {
    const row = rowFor(entry.name, entry.quality)
    row.held += entry.count
    row.held_on[entry.surface] = (row.held_on[entry.surface] ?? 0) + entry.count
  }
  for (const entry of placed) rowFor(entry.name, entry.quality).placed += entry.count
  const sorted = [...rows.values()].sort(
    (left, right) =>
      left.name.localeCompare(right.name) || levelOf(left.quality) - levelOf(right.quality)
  )
  const states = groupStates(groups, flows)
  const upgrades: QualityUpgrade[] = []
  for (const row of sorted) {
    const speeds = raw.crafting_speeds[row.name]
    const effects = raw.module_effects[row.name]
    if (row.held === 0 || (!speeds && !effects)) continue
    const kind = speeds ? 'machine' : 'module'
    const gainFrom = (from: string) =>
      speeds
        ? `crafting speed ${speeds[from] ?? 0} to ${speeds[row.quality] ?? 0}`
        : effectGain(effects?.[from] ?? {}, effects?.[row.quality] ?? {})
    // Only busy groups keep up, so only they gain output.
    const candidates = groups.flatMap((group) => {
      const { state, utilization } = states.get(group)!
      if (state !== 'busy') return []
      const lower = asArray(kind === 'machine' ? group.machines : group.modules).filter(
        (entry) => entry.name === row.name && levelOf(entry.quality) < levelOf(row.quality)
      )
      if (lower.length === 0) return []
      return [
        {
          group,
          utilization,
          from: lower.reduce((lowest, entry) =>
            levelOf(entry.quality) < levelOf(lowest.quality) ? entry : lowest
          ).quality,
          lower: lower.reduce((sum, entry) => sum + entry.count, 0),
          positions: [...new Set(lower.flatMap((entry) => asArray(entry.positions ?? [])))].slice(
            0,
            3
          ),
        },
      ]
    })
    candidates.sort(
      (left, right) =>
        right.utilization - left.utilization ||
        Math.min(row.held, right.lower) - Math.min(row.held, left.lower)
    )
    // Held stock is shared: each target takes what the ones ranked above it left.
    let remaining = row.held
    const targets: QualityUpgradeTarget[] = []
    for (const { group, utilization, from, lower, positions } of candidates) {
      if (remaining === 0) break
      const replace = Math.min(remaining, lower)
      remaining -= replace
      targets.push({
        surface: group.surface,
        recipe: group.recipe,
        tier: group.tier,
        state: 'busy',
        utilization,
        from,
        replace,
        gain: gainFrom(from),
        positions,
      })
    }
    if (targets.length === 0) continue
    upgrades.push({
      kind,
      name: row.name,
      quality: row.quality,
      held: row.held,
      targets: targets.slice(0, MAX_TARGETS),
    })
  }
  upgrades.sort(
    (left, right) => byGain(left.targets[0]!, right.targets[0]!) || right.held - left.held
  )
  return {
    rows: sorted,
    upgrades,
    wasted: wasted.map((entry) => ({ ...entry, positions: asArray(entry.positions) })),
  }
}

export function reportNote(window: string, empty: boolean): string {
  const note = `Flows are per surface, averaged over ${window}, and include every machine there. Statuses are a snapshot from the save. Loops for the same item on one surface are merged. Held counts logistic network storage and player inventories.`
  return empty
    ? `No quality found: no machine has a quality chance, and nothing uncommon or better is held or placed. ${note}`
    : note
}

/** Quality sources, upcycling loops, and quality stock, on every surface or only `surface`. */
export function buildQualityReport(raw: RawQualityReport, surface?: string): QualityReport {
  const onSurface = <T extends { surface: string }>(list: LuaList<T>) =>
    asArray(list).filter((entry) => surface === undefined || entry.surface === surface)
  const rules = asArray(raw.rules)
  const groups = onSurface(raw.groups)
  const flows = flowIndex(onSurface(raw.flows))
  const held = onSurface(raw.held)
  const found = findLoops(groups)
  const heldCount = stockIndex(held)
  const loops = found
    .map((loop) => buildLoop(rules, loop, flows, heldCount))
    .sort(
      (left, right) =>
        left.surface.localeCompare(right.surface) || left.item.localeCompare(right.item)
    )
  const inLoops = new Set(found.flatMap((loop) => [...loop.crafters, ...loop.recyclers]))
  const sources = buildSources(rules, groups, flows, inLoops)
  const stock = buildStock(
    raw,
    rules,
    groups,
    flows,
    held,
    onSurface(raw.placed),
    onSurface(raw.wasted)
  )
  const empty = sources.length === 0 && loops.length === 0 && stock.rows.length === 0
  return {
    rules,
    top: topQuality(rules),
    sources,
    loops,
    stock,
    window: raw.window,
    note: reportNote(raw.window, empty),
  }
}
