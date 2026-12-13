// Production-chain / ratio calculator driven by the game's own prototype data.
// Pure functions only: takes the object produced by lua/game_data.lua, so it can be tested without the game.
import type { Flow, MachineSetup, MiningRow, RecipeResultRow, SolveResult } from './shared/types.ts'

const EFFECTS = ['speed', 'productivity', 'consumption', 'pollution', 'quality'] as const
type Effect = (typeof EFFECTS)[number]
type Effects = Record<Effect, number>
const DEFAULT_RAW = new Set(['water'])
const LOWER_LIMITS: Effects = {
  speed: -0.8,
  consumption: -0.8,
  pollution: -0.8,
  productivity: 0,
  quality: 0,
}
const ALL_ALLOWED: Record<string, boolean> = Object.fromEntries(EFFECTS.map((e) => [e, true]))

export class CalcError extends Error {}

type Ingredient = {
  name: string
  type: string
  amount: number
}
type Product = {
  name: string
  type: string
  amount?: number
  amount_min?: number
  amount_max?: number
  probability?: number
  extra_count_fraction?: number
  ignored_by_productivity?: number
  base_average?: number
}
type RecipeData = {
  energy: number
  categories: string[]
  ingredients: Ingredient[] | Record<string, never>
  products: Product[] | Record<string, never>
  main_product?: string
  maximum_productivity?: number
  allowed_effects?: Record<string, boolean>
  hidden?: boolean
  enabled?: boolean
  research_productivity?: number
  surface_conditions?: { property: string; min?: number; max?: number }[]
}
type MachineData = {
  type: string
  categories: Record<string, boolean>
  crafting_speed: Record<string, number>
  module_slots?: number
  allowed_effects?: Record<string, boolean>
  effect_receiver?: {
    base_effect?: Partial<Effects>
    uses_module_effects?: boolean
    uses_beacon_effects?: boolean
  }
  energy_usage_watts: number
  surface_conditions?: { property: string; min?: number; max?: number }[]
  unlocked?: boolean
}
type BeaconData = {
  distribution_effectivity: number
  effectivity_bonus_per_quality_level?: number
  module_slots: number
  profile?: number[]
  allowed_effects?: Record<string, boolean>
}
type ResourceData = {
  category?: string
  mining_time: number
  products: { name: string; type: string; amount: number; probability?: number }[]
  required_fluid?: string
  infinite?: boolean
}
type DrillData = {
  mining_speed: number
  resource_categories?: Record<string, boolean>
  unlocked?: boolean
}
export type GameData = {
  qualities: { name: string; level: number }[]
  recipes: Record<string, RecipeData>
  machines: Record<string, MachineData>
  drills?: Record<string, DrillData>
  resources?: Record<string, ResourceData>
  modules?: Record<
    string,
    {
      category: string
      tier: number
      effects: Record<string, Partial<Effects>>
      unlocked?: boolean
    }
  >
  beacons?: Record<string, BeaconData>
  planets?: Record<string, Record<string, number>>
  mining_productivity?: number
}

/** Setup actually built in the player's factory (from find_machines), used instead of a calculated one. */
export type FactorySetup = {
  machine: string
  machine_quality?: string
  crafting_speed: number
  productivity: number
  effects?: Partial<Effects>
  modules?: { name: string; count: number; quality?: string }[]
  beacon_count?: number
  count: number
  surface: string
}

const list = <T>(value: T[] | Record<string, never> | undefined): T[] =>
  Array.isArray(value) ? value : []
const round = (x: number, digits = 3) => Math.round(x * 10 ** digits) / 10 ** digits

const SPEC = /^\s*(?:(\d+)\s*[x*]\s*)?([a-z0-9\-_]+)(?:\s*@\s*([a-z0-9\-_]+))?\s*$/i

export function parseSpec(entry: string): [number | null, string, string] {
  const match = SPEC.exec(entry)
  if (!match)
    throw new CalcError(`Can't parse '${entry}'. Use 'name', 'name@quality' or '3x name@quality'.`)
  return [match[1] ? Number(match[1]) : null, match[2]!, match[3] ?? 'normal']
}

export function fillSlots(entries: string[], slots: number): [number, string, string][] {
  const parsed = entries.map(parseSpec)
  const fixed = parsed.reduce((sum, [c]) => sum + (c ?? 0), 0)
  const fill = parsed.filter(([c]) => c === null)
  const remaining = Math.max(0, slots - fixed)
  const result: [number, string, string][] = []
  for (const [count, name, quality] of parsed) {
    let n = count
    if (n === null) {
      n = fill.length ? Math.floor(remaining / fill.length) : 0
      if (fill.length && fill[0]![1] === name && fill[0]![2] === quality)
        n += remaining % fill.length
    }
    if (n) result.push([n, name, quality])
  }
  const total = result.reduce((sum, [c]) => sum + c, 0)
  if (total > slots)
    throw new CalcError(`${total} modules specified but only ${slots} slots available.`)
  return result
}

export type RecipeRow = {
  recipe: string
  machine: string
  machineQuality: string
  craftsPerMin: number
  machines: number
  speed: number
  productivity: number
  effects: Partial<Effects>
  modules: string[]
  beacons: string | null
  powerWatts: number
  source: string
  notes: string[]
}

function mergeSetup(
  primary: MachineSetup | undefined,
  fallback: MachineSetup | undefined
): MachineSetup {
  const result: MachineSetup = { ...fallback }
  for (const [k, v] of Object.entries(primary ?? {})) {
    if (v !== undefined && v !== null) (result as Record<string, unknown>)[k] = v
  }
  return result
}

export type SolveOptions = {
  defaultSetup?: MachineSetup | undefined
  overrides?: Record<string, MachineSetup> | undefined
  recipeChoices?: Record<string, string> | undefined
  rawItems?: string[] | undefined
  planet?: string | undefined
  factorySetups?: Record<string, FactorySetup> | undefined
  includeMining?: boolean | undefined
  drill?: string | undefined
}

export class Calculator {
  readonly data: GameData
  readonly recipes: Record<string, RecipeData>
  readonly machines: Record<string, MachineData>
  private qualityLevels: Record<string, number>
  private producers = new Map<string, string[]>()
  private known = new Set<string>()
  readonly mined = new Map<string, string>()

  constructor(data: GameData) {
    this.data = data
    this.recipes = data.recipes
    this.machines = data.machines
    this.qualityLevels = Object.fromEntries(list(data.qualities).map((q) => [q.name, q.level]))
    for (const [name, r] of Object.entries(this.recipes)) {
      for (const p of list(r.products)) {
        if (!this.producers.has(p.name)) this.producers.set(p.name, [])
        this.producers.get(p.name)!.push(name)
        this.known.add(p.name)
      }
      for (const i of list(r.ingredients)) this.known.add(i.name)
    }
    for (const [resName, res] of Object.entries(data.resources ?? {})) {
      for (const p of list(res.products)) {
        // Fluids from wells/geysers (crude oil, sulfuric acid...) only count as raw if no real recipe makes them.
        if (res.infinite && this.recipeOptions(p.name).length) continue
        if (!this.mined.has(p.name)) this.mined.set(p.name, resName)
      }
    }
  }

  // ---------- recipe & machine selection ----------

  recipeOptions(item: string): string[] {
    return (this.producers.get(item) ?? []).filter((name) => {
      const r = this.recipes[name]!
      if (r.hidden || r.categories.includes('recycling')) return false
      // Barrel emptying only moves fluid around; it's never a real source.
      if (list(r.ingredients).some((i) => i.name.endsWith('-barrel')) && !item.endsWith('-barrel'))
        return false
      return true
    })
  }

  defaultRecipe(item: string): string | null {
    const options = this.recipeOptions(item)
    if (!options.length) return null
    const enabled = options.filter((o) => this.recipes[o]!.enabled)
    const pool = enabled.length ? enabled : options
    const score = (name: string): number[] => {
      const r = this.recipes[name]!
      return [
        name === item ? 1 : 0,
        r.main_product === item ? 1 : 0,
        -list(r.products).length,
        -list(r.ingredients).length,
      ]
    }
    return pool.reduce((best, cur) => {
      const a = score(cur)
      const b = score(best)
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]! ? cur : best
      return best
    })
  }

  machineCandidates(recipe: string, planet?: string): string[] {
    const cats = this.recipes[recipe]!.categories
    return Object.entries(this.machines)
      .filter(([name, m]) => name !== 'character' && m.type !== 'character')
      .filter(([, m]) => cats.some((c) => m.categories[c]))
      .filter(([, m]) => !planet || this.surfaceOk(m.surface_conditions, planet))
      .map(([name]) => name)
  }

  private surfaceOk(conditions: MachineData['surface_conditions'], planet: string): boolean {
    const props = this.data.planets?.[planet]
    if (!conditions || !props) return true
    for (const cond of list(conditions)) {
      const value = props[cond.property]
      if (value === undefined) continue
      if (value < (cond.min ?? -Infinity) || value > (cond.max ?? Infinity)) return false
    }
    return true
  }

  defaultMachine(recipe: string, planet?: string): string {
    const candidates = this.machineCandidates(recipe, planet)
    if (!candidates.length)
      throw new CalcError(
        `No machine can craft recipe '${recipe}'${planet ? ` on ${planet}` : ''}.`
      )
    const unlocked = candidates.filter((c) => this.machines[c]!.unlocked)
    const pool = unlocked.length ? unlocked : candidates
    const key = (c: string) => [
      this.machines[c]!.crafting_speed.normal ?? 0,
      this.machines[c]!.module_slots ?? 0,
    ]
    return pool.reduce((best, cur) => {
      const [a0, a1] = key(cur)
      const [b0, b1] = key(best)
      return a0! > b0! || (a0 === b0 && a1! > b1!) ? cur : best
    })
  }

  private canCraft(machine: string, recipe: string): boolean {
    const m = this.machines[machine]
    return !!m && this.recipes[recipe]!.categories.some((c) => m.categories[c])
  }

  // ---------- effects ----------

  private moduleEffects(name: string, quality: string): Partial<Effects> {
    const mod = this.data.modules?.[name]
    if (!mod)
      throw new CalcError(
        `Unknown module '${name}'. Known: ${Object.keys(this.data.modules ?? {})
          .sort()
          .join(', ')}`
      )
    const effects = mod.effects[quality]
    if (!effects) throw new CalcError(`Unknown quality '${quality}'.`)
    return effects
  }

  computeEffects(
    recipe: string,
    setup: MachineSetup,
    notes: string[]
  ): { totals: Effects; moduleLabels: string[]; beaconLabel: string | null } {
    const machine = this.machines[setup.machine!]!
    const allowedRecipe = this.recipes[recipe]!.allowed_effects ?? ALL_ALLOWED
    const allowedMachine = machine.allowed_effects ?? ALL_ALLOWED
    const receiver = machine.effect_receiver ?? {}
    const totals: Effects = { speed: 0, productivity: 0, consumption: 0, pollution: 0, quality: 0 }
    for (const [e, v] of Object.entries(receiver.base_effect ?? {})) totals[e as Effect] += v ?? 0

    const allowed = (effects: Partial<Effects>, extra?: Record<string, boolean>) =>
      Object.entries(effects).every(
        ([e, v]) =>
          !((v ?? 0) > 0) || (allowedRecipe[e] && allowedMachine[e] && (!extra || extra[e]))
      )

    const moduleLabels: string[] = []
    const slots = machine.module_slots ?? 0
    if (setup.modules?.length && receiver.uses_module_effects !== false) {
      for (const [count, name, quality] of fillSlots(setup.modules, slots)) {
        const effects = this.moduleEffects(name, quality)
        if (!allowed(effects)) {
          notes.push(`${name} is not allowed in ${setup.machine} for ${recipe}; ignored.`)
          continue
        }
        moduleLabels.push(`${count}x ${name}${quality !== 'normal' ? `@${quality}` : ''}`)
        for (const [e, v] of Object.entries(effects)) totals[e as Effect] += (v ?? 0) * count
      }
    } else if (setup.modules?.length && slots === 0) {
      notes.push(`${setup.machine} has no module slots.`)
    }

    let beaconLabel: string | null = null
    if (setup.beacons && setup.beacon_modules?.length && receiver.uses_beacon_effects !== false) {
      const [, beaconName, beaconQuality] = parseSpec(setup.beacon ?? 'beacon')
      const beacon = this.data.beacons?.[beaconName]
      if (!beacon) throw new CalcError(`Unknown beacon '${beaconName}'.`)
      const level = this.qualityLevels[beaconQuality] ?? 0
      const effectivity =
        beacon.distribution_effectivity + level * (beacon.effectivity_bonus_per_quality_level ?? 0)
      const profile = beacon.profile?.length ? beacon.profile : [1]
      const strength = profile[Math.min(setup.beacons, profile.length) - 1]!
      const perBeacon: Effects = {
        speed: 0,
        productivity: 0,
        consumption: 0,
        pollution: 0,
        quality: 0,
      }
      const labels: string[] = []
      for (const [count, name, quality] of fillSlots(setup.beacon_modules, beacon.module_slots)) {
        const effects = this.moduleEffects(name, quality)
        if (!allowed(effects, beacon.allowed_effects ?? ALL_ALLOWED)) {
          notes.push(
            `Beacon module ${name} isn't allowed in ${beaconName} or for ${recipe}; ignored.`
          )
          continue
        }
        labels.push(`${count}x ${name}${quality !== 'normal' ? `@${quality}` : ''}`)
        for (const [e, v] of Object.entries(effects)) perBeacon[e as Effect] += (v ?? 0) * count
      }
      for (const e of EFFECTS) totals[e] += perBeacon[e] * effectivity * strength * setup.beacons
      beaconLabel = `${setup.beacons}x ${beaconName}${beaconQuality !== 'normal' ? `@${beaconQuality}` : ''} [${labels.join(', ')}]`
    }

    for (const e of EFFECTS) totals[e] = Math.max(LOWER_LIMITS[e], totals[e])
    return { totals, moduleLabels, beaconLabel }
  }

  // ---------- per-recipe throughput ----------

  productAmount(product: Product, productivity: number): number {
    let base = product.base_average
    if (base === undefined) {
      const amount = product.amount ?? ((product.amount_min ?? 0) + (product.amount_max ?? 0)) / 2
      base = amount * (product.probability ?? 1) + (product.extra_count_fraction ?? 0)
    }
    const ignored = product.ignored_by_productivity ?? 0
    return base + Math.max(0, base - ignored) * productivity
  }

  netOutputs(recipe: string, productivity: number): Map<string, number> {
    const r = this.recipes[recipe]!
    const net = new Map<string, number>()
    for (const p of list(r.products))
      net.set(p.name, (net.get(p.name) ?? 0) + this.productAmount(p, productivity))
    for (const i of list(r.ingredients)) net.set(i.name, (net.get(i.name) ?? 0) - i.amount)
    return net
  }

  makeRow(
    recipe: string,
    item: string,
    defaultSetup: MachineSetup,
    overrides: Record<string, MachineSetup>,
    factorySetups: Record<string, FactorySetup>,
    planet?: string
  ): RecipeRow {
    const explicit = overrides[recipe] ?? overrides[item]
    const fs = factorySetups[recipe]
    if (!explicit && fs) {
      return {
        recipe,
        machine: fs.machine,
        machineQuality: fs.machine_quality ?? 'normal',
        craftsPerMin: 0,
        machines: 0,
        speed: fs.crafting_speed,
        productivity: fs.productivity,
        effects: fs.effects ?? {},
        modules: list(fs.modules).map(
          (m) => `${m.count}x ${m.name}${m.quality ? `@${m.quality}` : ''}`
        ),
        beacons: fs.beacon_count ? `${fs.beacon_count} beacons` : null,
        powerWatts: 0,
        source: `your factory (${fs.count} machines on ${fs.surface})`,
        notes: [],
      }
    }
    let setup = mergeSetup(explicit, defaultSetup)
    if (!setup.machine || !this.canCraft(setup.machine, recipe)) {
      if (explicit?.machine)
        throw new CalcError(
          `${explicit.machine} can't craft ${recipe}. Options: ${this.machineCandidates(recipe).join(', ')}`
        )
      setup = { ...setup, machine: this.defaultMachine(recipe, planet) }
    }
    if (!this.machines[setup.machine!]) throw new CalcError(`Unknown machine '${setup.machine}'.`)
    const quality = setup.quality ?? 'normal'
    const notes: string[] = []
    const { totals, moduleLabels, beaconLabel } = this.computeEffects(recipe, setup, notes)
    const r = this.recipes[recipe]!
    const baseSpeed = this.machines[setup.machine!]!.crafting_speed[quality]
    if (baseSpeed === undefined) throw new CalcError(`Unknown quality '${quality}'.`)
    const productivity = Math.min(
      totals.productivity + (r.research_productivity ?? 0),
      r.maximum_productivity ?? Infinity
    )
    return {
      recipe,
      machine: setup.machine!,
      machineQuality: quality,
      craftsPerMin: 0,
      machines: 0,
      speed: baseSpeed * (1 + totals.speed),
      productivity,
      effects: totals,
      modules: moduleLabels,
      beacons: beaconLabel,
      powerWatts: 0,
      source: 'calculated',
      notes,
    }
  }

  // ---------- solver ----------

  solve(targets: Record<string, number>, opts: SolveOptions = {}): SolveResult {
    const defaultSetup = opts.defaultSetup ?? {}
    const overrides = opts.overrides ?? {}
    const recipeChoices = opts.recipeChoices ?? {}
    const factorySetups = opts.factorySetups ?? {}
    // Water normally comes from offshore pumps, not ice melting.
    const raw = new Set([
      ...[...DEFAULT_RAW].filter((i) => !(i in recipeChoices)),
      ...(opts.rawItems ?? []),
    ])

    const chosen = new Map<string, string | null>()
    const recipeFor = (item: string): string | null => {
      if (chosen.has(item)) return chosen.get(item)!
      let pick: string | null
      if (raw.has(item)) pick = null
      else if (item in recipeChoices) {
        pick = recipeChoices[item]!
        if (!this.recipes[pick])
          throw new CalcError(
            `Unknown recipe '${pick}' for ${item}. Options: ${this.recipeOptions(item).join(', ')}`
          )
      } else if (this.mined.has(item)) pick = null
      else pick = this.defaultRecipe(item)
      chosen.set(item, pick)
      return pick
    }

    // Order items so every consumer is processed before its producers (reverse post-order DFS).
    const order: string[] = []
    const state = new Map<string, number>()
    const cycles = new Set<string>()
    const visit = (item: string): void => {
      if (state.get(item) === 2) return
      if (state.get(item) === 1) {
        cycles.add(item)
        return
      }
      state.set(item, 1)
      const r = recipeFor(item)
      if (r) for (const ing of list(this.recipes[r]!.ingredients)) visit(ing.name)
      state.set(item, 2)
      order.push(item)
    }
    for (const item of Object.keys(targets)) {
      if (!this.known.has(item) && !this.mined.has(item)) {
        throw new CalcError(
          `Unknown item/fluid '${item}'. Use lookup_recipe(search=...) to find the internal name.`
        )
      }
      visit(item)
    }
    order.reverse()

    const demand = new Map<string, number>(Object.entries(targets))
    const surplus = new Map<string, number>()
    const rows = new Map<string, RecipeRow>()
    const rawNeeded = new Map<string, number>()
    // Who consumes each item and how much, for the flow graph.
    const consumers = new Map<string, { node: string; rate: number }[]>()
    for (const [item, rate] of Object.entries(targets))
      consumers.set(item, [{ node: `target:${item}`, rate }])
    const addConsumer = (item: string, node: string, rate: number) => {
      if (!consumers.has(item)) consumers.set(item, [])
      consumers.get(item)!.push({ node, rate })
    }

    for (const item of order) {
      const need = (demand.get(item) ?? 0) - (surplus.get(item) ?? 0)
      surplus.delete(item)
      if (need <= 1e-12) {
        if (need < 0) surplus.set(item, -need)
        continue
      }
      const recipe = chosen.get(item)
      if (!recipe || (cycles.has(item) && !(item in targets))) {
        rawNeeded.set(item, (rawNeeded.get(item) ?? 0) + need)
        continue
      }
      let row = rows.get(recipe)
      if (!row) {
        row = this.makeRow(recipe, item, defaultSetup, overrides, factorySetups, opts.planet)
        rows.set(recipe, row)
      }
      const net = this.netOutputs(recipe, row.productivity)
      const perCraft = net.get(item) ?? 0
      if (perCraft <= 0)
        throw new CalcError(`Recipe ${recipe} does not produce a net positive amount of ${item}.`)
      const crafts = need / perCraft
      row.craftsPerMin += crafts
      for (const [name, amount] of net) {
        if (name === item) continue
        if (amount < 0) {
          demand.set(name, (demand.get(name) ?? 0) - amount * crafts)
          addConsumer(name, `recipe:${recipe}`, -amount * crafts)
        } else if (amount > 0) {
          surplus.set(name, (surplus.get(name) ?? 0) + amount * crafts)
        }
      }
    }

    const recipeRows: RecipeResultRow[] = []
    let totalPower = 0
    for (const row of rows.values()) {
      const r = this.recipes[row.recipe]!
      const perMachine = (row.speed * 60) / r.energy
      row.machines = perMachine ? row.craftsPerMin / perMachine : Infinity
      if (row.source === 'calculated') {
        row.powerWatts =
          this.machines[row.machine]!.energy_usage_watts *
          (1 + (row.effects.consumption ?? 0)) *
          row.machines
        totalPower += row.powerWatts
      }
      const entry: RecipeResultRow = {
        recipe: row.recipe,
        machine: row.machine + (row.machineQuality !== 'normal' ? `@${row.machineQuality}` : ''),
        machines_exact: round(row.machines),
        machines: Math.ceil(row.machines - 1e-9),
        effective_crafting_speed: round(row.speed, 4),
        productivity_bonus: round(row.productivity, 4),
        crafts_per_min: round(row.craftsPerMin),
        inputs_per_min: Object.fromEntries(
          list(r.ingredients).map((i) => [i.name, round(i.amount * row.craftsPerMin)])
        ),
        outputs_per_min: Object.fromEntries(
          list(r.products).map((p) => [
            p.name,
            round(this.productAmount(p, row.productivity) * row.craftsPerMin),
          ])
        ),
        setup_source: row.source,
      }
      if (row.modules.length) entry.modules = row.modules
      if (row.beacons) entry.beacons = row.beacons
      const shown = Object.fromEntries(
        Object.entries(row.effects)
          .filter(([, v]) => Math.abs(v ?? 0) > 1e-9)
          .map(([k, v]) => [k, round(v ?? 0, 4)])
      )
      if (Object.keys(shown).length) entry.effects = shown
      if (row.powerWatts) entry.power_mw = round(row.powerWatts / 1e6)
      if (row.notes.length) entry.notes = row.notes
      if (r.main_product) {
        const alternatives = this.recipeOptions(r.main_product).filter((o) => o !== row.recipe)
        if (alternatives.length) entry.alternative_recipes = alternatives.slice(0, 6)
      }
      recipeRows.push(entry)
    }

    const flows = this.buildFlows(consumers, rows, rawNeeded, surplus)

    const mining: MiningRow[] = []
    if (opts.includeMining !== false) {
      const miningProd = this.data.mining_productivity ?? 0
      for (const [item, rate] of rawNeeded) {
        const resName = this.mined.get(item)
        if (!resName) continue
        const res = this.data.resources![resName]!
        if (res.infinite || list(res.products).some((p) => p.name === item && p.type === 'fluid'))
          continue
        const drillName = opts.drill ?? this.defaultDrill(res.category)
        if (!drillName) continue
        const d = this.data.drills![drillName]!
        const product = list(res.products).find((p) => p.name === item)
        const amount = product ? product.amount * (product.probability ?? 1) : 1
        const perDrill = ((60 * d.mining_speed) / res.mining_time) * amount * (1 + miningProd)
        mining.push({
          item,
          resource: resName,
          drill: drillName,
          drills_exact: round(rate / perDrill, 2),
          drills: Math.ceil(rate / perDrill - 1e-9),
          per_drill_per_min: round(perDrill),
          note:
            'No modules/beacons on drills; mining productivity research included.' +
            (res.required_fluid ? ` Also needs ${res.required_fluid}.` : ''),
        })
      }
    }

    const byproducts = Object.fromEntries(
      [...surplus].filter(([, v]) => v > 1e-9).map(([k, v]) => [k, round(v)])
    )
    return {
      targets_per_min: targets,
      recipes: recipeRows.sort((a, b) => b.machines_exact - a.machines_exact),
      raw_inputs_per_min: Object.fromEntries(
        [...rawNeeded].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, round(v)])
      ),
      byproducts_per_min: byproducts,
      mining,
      total_power_mw: round(totalPower / 1e6),
      cycles_treated_as_raw: cycles.size ? [...cycles].sort() : null,
      flows,
    }
  }

  // Splits each item's supply across its consumers proportionally, giving recipe->recipe edges for a Sankey diagram.
  private buildFlows(
    consumers: Map<string, { node: string; rate: number }[]>,
    rows: Map<string, RecipeRow>,
    rawNeeded: Map<string, number>,
    surplus: Map<string, number>
  ): Flow[] {
    const suppliers = new Map<string, { node: string; rate: number }[]>()
    const addSupplier = (item: string, node: string, rate: number) => {
      if (rate <= 1e-9) return
      if (!suppliers.has(item)) suppliers.set(item, [])
      suppliers.get(item)!.push({ node, rate })
    }
    for (const row of rows.values()) {
      for (const p of list(this.recipes[row.recipe]!.products)) {
        addSupplier(
          p.name,
          `recipe:${row.recipe}`,
          this.productAmount(p, row.productivity) * row.craftsPerMin
        )
      }
    }
    for (const [item, rate] of rawNeeded) addSupplier(item, `raw:${item}`, rate)
    for (const [item, rate] of surplus)
      if (rate > 1e-9) {
        if (!consumers.has(item)) consumers.set(item, [])
        consumers.get(item)!.push({ node: `byproduct:${item}`, rate })
      }

    const flows: Flow[] = []
    for (const [item, sinks] of consumers) {
      const sources = suppliers.get(item) ?? []
      const supply = sources.reduce((s, x) => s + x.rate, 0)
      if (!supply) continue
      for (const sink of sinks) {
        for (const source of sources) {
          if (source.node === sink.node) continue
          const rate = (sink.rate * source.rate) / supply
          if (rate > 1e-6) flows.push({ from: source.node, to: sink.node, item, rate: round(rate) })
        }
      }
    }
    return flows
  }

  private defaultDrill(category?: string): string | null {
    const drills = this.data.drills ?? {}
    const options = Object.keys(drills).filter(
      (n) => !category || drills[n]!.resource_categories?.[category]
    )
    const unlocked = options.filter((n) => drills[n]!.unlocked)
    const pool = unlocked.length ? unlocked : options
    if (!pool.length) return null
    return pool.reduce((best, cur) =>
      drills[cur]!.mining_speed > drills[best]!.mining_speed ? cur : best
    )
  }
}
