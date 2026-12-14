// Traces why research or an item is slow, from machine statuses and production stats, down to a root cause.
import {
  asArray,
  type BottleneckFinding,
  type BottleneckReport,
  type BottleneckStep,
  type BottleneckTarget,
  type BottleneckVerdict,
  classifyProducers,
  type LuaList,
  type ResearchPack,
  type ResearchReport,
  statusCategory,
} from './shared/types.ts'

/** Share of a pack's consumption that spoils before labs use it, worth a finding. */
export const SPOIL_SHARE = 0.1
/** Ingredient freshness below this is a finding. */
export const LOW_FRESHNESS = 0.5
/** Steps before the trace stops. */
export const MAX_DEPTH = 12

const STALE_FIX =
  'Ship it faster or from closer, use higher quality (it spoils slower), or make more'

const NOTE =
  "Machine statuses are a snapshot from the save, while rates are averaged over the window. Items shipped between surfaces (rockets, platforms) can't be followed one by one. Machine counts assume the most common setup of the machines already there."

export type RawRate = { name: string; type: string; per_min: number }

export type RawSetup = {
  machine: string
  quality: string
  modules: LuaList<{ name: string; count: number }>
  beacons: number
  /** Average output of one machine with this setup. */
  outputs: LuaList<RawRate>
}

/** Machines on one surface running one recipe, or drills on one resource. */
export type RawProducer = {
  surface: string
  kind: 'crafting' | 'mining'
  /** Recipe name, or the resource for drills. */
  recipe: string
  count: number
  statuses: Record<string, number>
  /** Theoretical rates at full speed, summed over the machines. */
  outputs: LuaList<RawRate>
  inputs: LuaList<RawRate>
  /** Starved machines missing each ingredient. */
  missing: Record<string, number>
  /** The most common setup in the group. */
  setup: RawSetup
  /** Electric networks of machines with no or low power. */
  networks: LuaList<number>
  positions: LuaList<string>
  /** Machines short of an ingredient. */
  starved_positions: LuaList<string>
  /** Machines with no or low power or fuel. */
  power_positions: LuaList<string>
}

export type RawFlow = {
  surface: string
  name: string
  produced_per_min: number
  consumed_per_min: number
}

/** Count-weighted freshness of a spoilable item in crafting machine inputs. */
export type RawFreshness = { surface: string; name: string; freshness: number }

export type RawBottleneckReport = {
  producers: LuaList<RawProducer>
  flows: LuaList<RawFlow>
  freshness: LuaList<RawFreshness>
  surfaces: LuaList<string>
  window: string
}

type TraceOptions = {
  depth: number
  visited: ReadonlySet<string>
  /** Machines that need this item are starved of it, so spare output means it doesn't reach them. */
  starved: boolean
  /** Reached through a surface hop, so delivery means shipping rather than belts. */
  shipped: boolean
  /** Freshness at the labs, from Research. Research's need already includes it. */
  freshness?: number | undefined
}

type MakeStep = (
  verdict: BottleneckVerdict,
  message: string,
  fix?: string,
  positions?: string[]
) => BottleneckStep

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits
const percent = (share: number) => `${Math.round(share * 100)}%`
const key = (surface: string, name: string) => `${surface}|${name}`
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

/** One item's rate in a list of rates, 0 when absent. */
const rateOf = (rates: LuaList<RawRate>, item: string) =>
  asArray(rates).find((entry) => entry.name === item)?.per_min ?? 0

/** Status counts of several groups added together. */
function mergeStatuses(groups: { statuses: Record<string, number> }[]) {
  const statuses: Record<string, number> = {}
  for (const group of groups) {
    for (const [status, count] of Object.entries(group.statuses)) {
      statuses[status] = (statuses[status] ?? 0) + count
    }
  }
  return statuses
}

/** Status weights of several groups: each machine counts as its share of the item's capacity. */
function weightedStatuses(groups: RawProducer[], item: string) {
  const weights: Record<string, number> = {}
  for (const group of groups) {
    const perMachine = rateOf(group.outputs, item) / group.count
    for (const [status, count] of Object.entries(group.statuses)) {
      weights[status] = (weights[status] ?? 0) + count * perMachine
    }
  }
  return weights
}

/** Up to 3 positions of one status category across groups, or undefined when none were kept. */
function pickPositions(groups: RawProducer[], field: 'starved_positions' | 'power_positions') {
  const positions = groups.flatMap((group) => asArray(group[field])).slice(0, 3)
  return positions.length > 0 ? positions : undefined
}

/** Machines without power or fuel, starved, or out of ore. */
function countState(statuses: Record<string, number>, state: 'power' | 'starved' | 'depleted') {
  let total = 0
  for (const [status, count] of Object.entries(statuses)) {
    const depleted = status === 'no_minable_resources'
    if (state === 'depleted' ? depleted : !depleted && statusCategory(status) === state) {
      total += count
    }
  }
  return total
}

const toFinding = (step: BottleneckStep): BottleneckFinding => ({
  item: step.item,
  surface: step.surface,
  verdict: step.verdict,
  message: step.message,
  ...(step.fix !== undefined && { fix: step.fix }),
  positions: step.positions,
})

const notMade = (item: string): BottleneckStep => ({
  item,
  surface: null,
  verdict: 'not_made',
  message: `Nothing makes ${item}`,
  need_per_min: null,
  produced_per_min: 0,
  consumed_per_min: 0,
  capacity_per_min: 0,
  machines: 0,
  statuses: {},
  positions: [],
})

/** "assembling-machine-3 (rare) with 4 x productivity-module-3 and 8 beacons" */
export function setupText(setup: RawSetup) {
  const quality = setup.quality === 'normal' ? '' : ` (${setup.quality})`
  const extras = [
    ...asArray(setup.modules).map((module) => `${module.count} x ${module.name}`),
    ...(setup.beacons > 0 ? [`${setup.beacons} beacons`] : []),
  ]
  return `${setup.machine}${quality}${extras.length > 0 ? ` with ${extras.join(' and ')}` : ''}`
}

class Tracer {
  readonly also: BottleneckFinding[] = []
  private readonly producers: RawProducer[]
  private readonly flows: Map<string, RawFlow>
  private readonly freshness: Map<string, number>

  constructor(raw: RawBottleneckReport) {
    this.producers = asArray(raw.producers)
    this.flows = new Map(asArray(raw.flows).map((flow) => [key(flow.surface, flow.name), flow]))
    this.freshness = new Map(
      asArray(raw.freshness).map((entry) => [key(entry.surface, entry.name), entry.freshness])
    )
  }

  flow(surface: string, item: string): RawFlow {
    return (
      this.flows.get(key(surface, item)) ?? {
        surface,
        name: item,
        produced_per_min: 0,
        consumed_per_min: 0,
      }
    )
  }

  /** Surfaces other than `except` that produce the item, most spare first. */
  sources(item: string, except?: string) {
    return [...this.flows.values()]
      .filter((flow) => flow.name === item && flow.surface !== except && flow.produced_per_min > 0)
      .map((flow) => ({
        ...flow,
        spare: Math.max(0, flow.produced_per_min - flow.consumed_per_min),
      }))
      .sort(
        (left, right) => right.spare - left.spare || right.produced_per_min - left.produced_per_min
      )
  }

  /** Surfaces with machines that make the item, most capacity first, then surfaces that produce it some other way. */
  makers(item: string) {
    const capacity = new Map<string, number>()
    for (const group of this.producers) {
      const output = rateOf(group.outputs, item)
      if (output > 0) capacity.set(group.surface, (capacity.get(group.surface) ?? 0) + output)
    }
    const built = [...capacity]
      .sort((left, right) => right[1] - left[1])
      .map(([surface]) => surface)
    const other = this.sources(item)
      .map((flow) => flow.surface)
      .filter((surface) => !capacity.has(surface))
    return [...built, ...other]
  }

  /** The surface that uses the most of an item, else the one that makes the most. */
  consumerSurface(item: string) {
    const used = [...this.flows.values()]
      .filter((flow) => flow.name === item && flow.consumed_per_min > 0)
      .sort((left, right) => right.consumed_per_min - left.consumed_per_min)[0]
    return used?.surface ?? this.sources(item)[0]?.surface
  }

  /** The chain from this item on this surface down to a root cause. */
  trace(
    item: string,
    surface: string,
    need: number | null,
    options: TraceOptions
  ): BottleneckStep[] {
    const groups = this.producers.filter(
      (group) => group.surface === surface && rateOf(group.outputs, item) > 0
    )
    const freshness = options.freshness ?? this.freshness.get(key(surface, item))
    const step = this.stepMaker(item, surface, need, groups, freshness)
    const id = key(surface, item)
    if (options.visited.has(id)) {
      return [step('cut_off', `${item} on ${surface} loops back into the chain`)]
    }
    if (options.depth >= MAX_DEPTH) {
      return [step('cut_off', `Trace cut off after ${MAX_DEPTH} steps`)]
    }
    const next: TraceOptions = {
      ...options,
      depth: options.depth + 1,
      visited: new Set(options.visited).add(id),
    }
    const steps =
      groups.length === 0
        ? this.unbuilt(item, surface, need, step, next, freshness)
        : this.built(item, surface, need, groups, step, next)
    this.noteGroups(item, groups, steps[0]!.verdict)
    if (options.freshness === undefined && freshness !== undefined && freshness < LOW_FRESHNESS) {
      this.also.push({
        item,
        surface,
        verdict: 'stale',
        message: `${item} reaches machines on ${surface} ${percent(freshness)} fresh. What they make from it spoils sooner`,
        positions: [],
      })
    }
    return steps
  }

  /** Labs use every pack of a tech at the same pace, so a pack that doesn't spoil shows how many they use. */
  noteSpoiling(packs: ResearchPack[]) {
    const reference = packs.find(
      (pack) => pack.freshness === undefined && pack.consumed_per_min > 0
    )
    if (!reference) return
    for (const pack of packs) {
      if (pack.freshness === undefined || pack.freshness <= 0) continue
      const used =
        ((reference.consumed_per_min / reference.per_unit) * pack.per_unit) / pack.freshness
      const spoiled = pack.consumed_per_min - used
      if (spoiled > pack.consumed_per_min * SPOIL_SHARE) {
        this.also.push({
          item: pack.name,
          surface: null,
          verdict: 'spoiling',
          message: `About ${round(spoiled)}/min of ${pack.name} spoils before labs use it (${round(pack.consumed_per_min)}/min consumed, labs use about ${round(used)}/min at ${percent(pack.freshness)} freshness)`,
          fix: 'Ship smaller batches more often, or keep fewer packs waiting',
          positions: [],
        })
      }
    }
  }

  private stepMaker(
    item: string,
    surface: string,
    need: number | null,
    groups: RawProducer[],
    freshness: number | undefined
  ): MakeStep {
    const flow = this.flow(surface, item)
    return (verdict, message, fix, positions) => ({
      item,
      surface,
      verdict,
      message,
      ...(fix !== undefined && { fix }),
      need_per_min: need === null ? null : round(need),
      produced_per_min: round(flow.produced_per_min),
      consumed_per_min: round(flow.consumed_per_min),
      capacity_per_min: round(sum(groups.map((group) => rateOf(group.outputs, item)))),
      machines: sum(groups.map((group) => group.count)),
      statuses: mergeStatuses(groups),
      ...(freshness !== undefined && { freshness: round(freshness, 2) }),
      positions: positions ?? groups.flatMap((group) => asArray(group.positions)).slice(0, 3),
    })
  }

  /** Where machines on this surface use the item. */
  private consumerPositions(surface: string, item: string) {
    return this.producers
      .filter((group) => group.surface === surface && rateOf(group.inputs, item) > 0)
      .flatMap((group) => asArray(group.positions))
      .slice(0, 3)
  }

  /** No machines make the item here: something untraced makes it, or it's shipped in. */
  private unbuilt(
    item: string,
    surface: string,
    need: number | null,
    step: MakeStep,
    next: TraceOptions,
    freshness: number | undefined
  ): BottleneckStep[] {
    const produced = this.flow(surface, item).produced_per_min
    if (produced > 0) {
      return [
        step(
          'raw',
          `${item} on ${surface} comes from something this tool doesn't trace (eg. pumps, asteroid collectors, or hand crafting), ${round(produced)}/min`
        ),
      ]
    }
    const sources = this.sources(item, surface)
    const main = sources[0]
    if (!main) return [step('not_made', `Nothing makes ${item}`)]
    const total = sum(sources.map((source) => source.spare))
    const from = sources
      .map((source) =>
        source.consumed_per_min > 0
          ? `${source.surface} (${round(source.produced_per_min)}/min made, ${round(source.spare)}/min spare)`
          : `${source.surface} (${round(source.produced_per_min)}/min)`
      )
      .join(', ')
    const fresh =
      freshness !== undefined && freshness < 1
        ? `, ${percent(freshness)} fresh at the consumers`
        : ''
    if (need !== null && total >= need) {
      return [
        step(
          'delivery',
          `${item} comes from ${from}${fresh}. That's enough for the ${round(need)}/min needed on ${surface}, but not enough of it arrives`,
          'Check the rockets, platforms, or trains that bring it here',
          this.consumerPositions(surface, item)
        ),
      ]
    }
    if (need !== null && next.freshness !== undefined && total >= need * next.freshness) {
      return [
        step(
          'stale',
          `${item} comes from ${from}, enough if it arrived fresh. It arrives ${percent(next.freshness)} fresh, which raises the need to ${round(need)}/min`,
          STALE_FIX,
          this.consumerPositions(surface, item)
        ),
      ]
    }
    // Other sources keep supplying, so the main one needs its own use plus the rest.
    const rest = need === null ? null : main.consumed_per_min + (need - (total - main.spare))
    return [
      step('imported', `${item} comes from ${from}${fresh}`),
      ...this.trace(item, main.surface, rest, { ...next, shipped: true, freshness: undefined }),
    ]
  }

  /** Machines make the item here: classify them and follow the cause. */
  private built(
    item: string,
    surface: string,
    need: number | null,
    groups: RawProducer[],
    step: MakeStep,
    next: TraceOptions
  ): BottleneckStep[] {
    const flow = this.flow(surface, item)
    const capacity = sum(groups.map((group) => rateOf(group.outputs, item)))
    const machines = sum(groups.map((group) => group.count))
    const statuses = mergeStatuses(groups)
    const weights = weightedStatuses(groups, item)
    const state = classifyProducers(flow.produced_per_min, capacity, weights)
    const utilization = capacity > 0 ? flow.produced_per_min / capacity : 0
    const busiest = groups.reduce((best, group) => (group.count > best.count ? group : best))
    const making = `machines making ${item} on ${surface}`
    const staleMessage = (wanted: number, freshness: number) =>
      `Machines making ${item} on ${surface} can make ${round(capacity)}/min, enough if it arrived fresh. It arrives ${percent(freshness)} fresh, which raises the need to ${round(wanted)}/min`
    const underBuilt = (wanted: number) => {
      const perMachine = rateOf(busiest.setup.outputs, item)
      const add = perMachine > 0 ? Math.ceil((wanted - capacity) / perMachine) : 0
      return {
        message: `${machines} ${machines === 1 ? 'machine makes' : 'machines make'} at most ${round(capacity)}/min of ${item} on ${surface}, and ${round(wanted)}/min is needed`,
        fix: add > 0 ? `Add ${add} x ${setupText(busiest.setup)}` : 'Build more of these machines',
      }
    }
    const short = need !== null && capacity < need

    if (state === 'power') {
      const networks = [...new Set(groups.flatMap((group) => asArray(group.networks)))]
      const where = networks.length > 0 ? ` (electric network ${networks.join(', ')})` : ''
      return [
        step(
          'no_power',
          `${countState(statuses, 'power')} of ${machines} ${making} have no power or fuel${where}`,
          'Check the power network (get_power_stats) or the fuel supply',
          pickPositions(groups, 'power_positions')
        ),
      ]
    }
    if (state === 'depleted') {
      return [
        step(
          'depleted',
          `${countState(statuses, 'depleted')} of ${machines} drills mining ${item} on ${surface} have run out`,
          'Move the drills to a new patch'
        ),
      ]
    }
    if (state === 'starved') {
      if (short) {
        if (next.freshness !== undefined && capacity >= need * next.freshness) {
          this.also.push({
            item,
            surface,
            verdict: 'stale',
            message: staleMessage(need, next.freshness),
            fix: STALE_FIX,
            positions: [],
          })
        } else {
          const { message, fix } = underBuilt(need)
          this.also.push({ item, surface, verdict: 'under_built', message, fix, positions: [] })
        }
      }
      return this.starved(item, surface, groups, statuses, machines, step, next)
    }
    if (state === 'idle') {
      const working = sum(
        Object.entries(weights)
          .filter(([status]) => statusCategory(status) === 'working')
          .map(([, weight]) => weight)
      )
      if (working >= sum(Object.values(weights)) / 2) {
        const biggest = groups.reduce((best, group) =>
          rateOf(group.outputs, item) > rateOf(best.outputs, item) ? group : best
        )
        const inputs = asArray(biggest.inputs).map((input) => input.name)
        return [
          step(
            'idle',
            `Machines making ${item} on ${surface} run at ${percent(utilization)} of their ${round(capacity)}/min (${round(flow.produced_per_min)}/min made, ${round(flow.consumed_per_min)}/min used). Most were working at save time, so their inputs arrive unevenly or their output backs up now and then`,
            inputs.length > 0
              ? `Check what feeds ${biggest.recipe}: ${inputs.join(', ')}`
              : 'Check what feeds these machines'
          ),
        ]
      }
      const idle = Object.entries(statuses)
        .filter(([status]) => statusCategory(status) !== 'working')
        .sort((left, right) => right[1] - left[1])
      const count = sum(idle.map(([, value]) => value))
      const message =
        count > 0
          ? `${count} of ${machines} ${making} are idle (${idle
              .slice(0, 2)
              .map(([status, value]) => `${status.replaceAll('_', ' ')} ${value}`)
              .join(', ')})`
          : `${making[0]!.toUpperCase()}${making.slice(1)} ran at ${percent(utilization)} of capacity, but all were working at save time. The window may cover a stop`
      return [step('idle', message, 'Check these machines in game')]
    }
    if (
      next.freshness !== undefined &&
      need !== null &&
      capacity < need &&
      capacity >= need * next.freshness
    ) {
      return [step('stale', staleMessage(need, next.freshness), STALE_FIX)]
    }
    if (short) {
      const { message, fix } = underBuilt(need)
      return [step('under_built', message, fix)]
    }
    if (state === 'backed_up') {
      const stall = this.byproduct(surface, item, busiest)
      if (stall) {
        const stalled = this.flow(surface, stall)
        return [
          step(
            'byproduct',
            `${busiest.recipe} on ${surface} is stalled by ${stall} backing up (${round(stalled.consumed_per_min)} of ${round(stalled.produced_per_min)}/min used)`,
            `Use more ${stall}, or get rid of the extra`
          ),
        ]
      }
    }
    if (next.starved) {
      const near = asArray(busiest.positions)[0]
      return [
        step(
          'delivery',
          `Machines making ${item} on ${surface} have spare output (${percent(utilization)} busy), but the machines that need it are starved`,
          next.shipped
            ? 'Check the rockets, platforms, or trains that carry it'
            : `Check the belts, inserters, or bots between them${near ? ` (get_belt_flow near ${near})` : ''}`
        ),
      ]
    }
    if (state === 'busy') {
      return [
        step(
          'ok',
          `Machines making ${item} on ${surface} run at ${percent(utilization)} of their ${round(capacity)}/min${need === null ? '' : `, enough for ${round(need)}/min`}`,
          need === null ? 'Pass a rate to check them against a target' : undefined
        ),
      ]
    }
    return [
      step(
        'backed_up',
        `${item} backs up on ${surface}: consumers take ${round(flow.consumed_per_min)}/min of the ${round(capacity)}/min the machines can make`,
        'Look at what uses it, or make less'
      ),
    ]
  }

  /** Follows the ingredient the most starved machines are missing. */
  private starved(
    item: string,
    surface: string,
    groups: RawProducer[],
    statuses: Record<string, number>,
    machines: number,
    step: MakeStep,
    next: TraceOptions
  ): BottleneckStep[] {
    const group = groups.reduce((best, entry) =>
      countState(entry.statuses, 'starved') > countState(best.statuses, 'starved') ? entry : best
    )
    const missingEntries = Object.entries(group.missing).sort((left, right) => right[1] - left[1])
    // A catalyst recipe uses its own product, which would only loop back here.
    const [ingredient, missing] = missingEntries.find(([name]) => name !== item) ?? []
    const starvedCount = countState(statuses, 'starved')
    const message = `${starvedCount} of ${machines} machines making ${item} on ${surface} are starved`
    const selfMissing = group.missing[item]
    const positions = pickPositions([group], 'starved_positions')
    if (ingredient === undefined && selfMissing !== undefined) {
      return [
        step(
          'starved',
          `${message}, ${selfMissing} of them missing ${item} itself (it's one of its own ingredients)`,
          `Feed more of the ${item} they make back into them`,
          positions
        ),
      ]
    }
    if (ingredient === undefined || missing === undefined) {
      return [step('starved', message, 'Check what feeds these machines', positions)]
    }
    // What it uses now plus what the starved machines would use.
    const need =
      this.flow(surface, ingredient).consumed_per_min +
      (missing * rateOf(group.inputs, ingredient)) / group.count
    return [
      step('starved', `${message}, ${missing} of them missing ${ingredient}`, undefined, positions),
      ...this.trace(ingredient, surface, need, {
        ...next,
        starved: true,
        shipped: false,
        freshness: undefined,
      }),
    ]
  }

  /** Another output of the recipe that backs up and stalls it, if any. */
  private byproduct(surface: string, item: string, group: RawProducer) {
    const share = (name: string) => {
      const flow = this.flow(surface, name)
      return flow.produced_per_min > 0 ? flow.consumed_per_min / flow.produced_per_min : 1
    }
    const worst = asArray(group.outputs)
      .filter((output) => output.name !== item)
      .reduce<string | undefined>(
        (lowest, output) =>
          lowest === undefined || share(output.name) < share(lowest) ? output.name : lowest,
        undefined
      )
    return worst !== undefined && share(worst) < share(item) ? worst : undefined
  }

  /** Unpowered or depleted machines that aren't the step's verdict. */
  private noteGroups(item: string, groups: RawProducer[], verdict: BottleneckVerdict) {
    for (const group of groups) {
      const positions = asArray(group.positions)
      const unpowered = countState(group.statuses, 'power')
      if (unpowered > 0 && verdict !== 'no_power') {
        this.also.push({
          item,
          surface: group.surface,
          verdict: 'no_power',
          message: `${unpowered} ${group.setup.machine} making ${item} on ${group.surface} have no power or fuel`,
          positions: pickPositions([group], 'power_positions') ?? positions,
        })
      }
      const depleted = countState(group.statuses, 'depleted')
      if (depleted > 0 && verdict !== 'depleted') {
        this.also.push({
          item,
          surface: group.surface,
          verdict: 'depleted',
          message: `${depleted} drills mining ${item} on ${group.surface} have run out`,
          fix: 'Move the drills to a new patch',
          positions,
        })
      }
    }
  }
}

/** Starts from Research's limit, then traces the limiting pack and every other short pack. */
function researchChain(tracer: Tracer, research: ResearchReport): BottleneckStep[] {
  const { limit } = research
  const statuses = mergeStatuses(research.labs)
  const first = (verdict: BottleneckVerdict, fix?: string): BottleneckStep => ({
    item: 'research',
    surface: null,
    verdict,
    message: limit.message,
    ...(fix !== undefined && { fix }),
    need_per_min: null,
    produced_per_min: research.rate_per_min,
    consumed_per_min: 0,
    capacity_per_min: research.capacity_per_min,
    machines: research.labs_total,
    statuses,
    positions: [],
  })
  if (limit.kind === 'idle') return [first('idle')]
  if (limit.kind === 'no_labs') {
    return [first('labs', 'Build labs that accept every pack of the current tech')]
  }
  if (limit.kind === 'power') {
    return [first('no_power', 'Check the power network the labs are on (get_power_stats)')]
  }
  // The last non-pack kind is 'labs'. Checking `!== 'pack'` is what narrows the union for TypeScript.
  if (limit.kind !== 'pack') {
    return [first('labs', 'Build more labs, or give them speed modules or beacons')]
  }
  const pack = research.packs.find((entry) => entry.name === limit.pack)
  const surface = tracer.consumerSurface(limit.pack)
  // Labs are the starved consumer, so spare output upstream means delivery.
  const rest = surface
    ? tracer.trace(limit.pack, surface, limit.need_per_min, {
        depth: 1,
        visited: new Set(),
        starved: true,
        shipped: false,
        freshness: pack?.freshness,
      })
    : [notMade(limit.pack)]
  for (const other of research.packs) {
    if (other.name === limit.pack || other.shortfall_per_min <= 0) continue
    const otherSurface = tracer.consumerSurface(other.name)
    if (!otherSurface) continue
    const root = tracer
      .trace(other.name, otherSurface, other.need_per_min, {
        depth: 1,
        visited: new Set(),
        starved: false,
        shipped: false,
        freshness: other.freshness,
      })
      .at(-1)
    if (root && root.verdict !== 'ok') tracer.also.push(toFinding(root))
  }
  tracer.noteSpoiling(research.packs)
  return [first('research'), ...rest]
}

/** One chain on the given surface, or the one with the most capacity. */
function itemChain(tracer: Tracer, target: BottleneckTarget): BottleneckStep[] {
  const [main, ...others] = target.surface ? [target.surface] : tracer.makers(target.item)
  if (main === undefined) return [notMade(target.item)]
  for (const surface of others) {
    tracer.also.push({
      item: target.item,
      surface,
      verdict: 'elsewhere',
      message: `${target.item} is also made on ${surface} (${round(tracer.flow(surface, target.item).produced_per_min)}/min)`,
      positions: [],
    })
  }
  return tracer.trace(target.item, main, target.rate ?? null, {
    depth: 0,
    visited: new Set(),
    starved: false,
    shipped: false,
  })
}

/** Traces research (pass its report) or an item down to the root cause. */
export function buildBottleneckReport(
  raw: RawBottleneckReport,
  target: BottleneckTarget,
  research?: ResearchReport
): BottleneckReport {
  const tracer = new Tracer(raw)
  const chain = research ? researchChain(tracer, research) : itemChain(tracer, target)
  // Traces can cross the same steps, so keep each finding once.
  const identity = (entry: BottleneckFinding | BottleneckStep) =>
    `${entry.verdict}|${entry.surface}|${entry.item}|${entry.message}`
  const seen = new Set(chain.map(identity))
  const also = tracer.also.filter((finding) => {
    const id = identity(finding)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  return { target, chain, also, window: raw.window, note: NOTE }
}
