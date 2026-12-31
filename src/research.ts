// Turns the research probe's queue, labs, and pack flows into ETAs and what limits research.
import { TICKS_PER_SECOND } from './schedule.ts'
import {
  asArray,
  classifyProducers,
  type LuaList,
  ALSO_SHORT_MARGIN,
  PACK_TOLERANCE,
  type ResearchBlock,
  type ResearchIngredient,
  type ResearchLimit,
  type ResearchPack,
  type ResearchReport,
  type ResearchTech,
} from './shared/types.ts'

const NOTE = `Rates are averaged over the window, which can span a tech switch. The current tech is measured from science pack consumption, queued techs are estimated from pack supply and lab capacity. Supply is production, or the machines' capacity when they are backed up. Buffered packs can let consumption run ahead of production for a while. Consumption includes packs that spoil. Need is what labs would use at full capacity, divided by freshness for packs that spoil (stale packs give less research).`

/** What `research.lua` returns per tech. `progress` is only set on the current tech. */
export type RawTech = {
  name: string
  level: number
  units: number
  unit_ticks: number
  ingredients: LuaList<ResearchIngredient>
  progress?: number
}

/** Labs of one prototype and quality. */
export type RawLabGroup = {
  name: string
  quality: string
  count: number
  statuses: Record<string, number>
  base_speed: number
  /** Average module and beacon effects per lab. */
  module_speed: number
  module_productivity: number
  inputs: LuaList<string>
  /** Share of each pack a unit uses up (biolabs 0.5). */
  drain: number
  /** Pack name to labs missing science packs that have none of it (only labs that accept the current tech). */
  missing: Record<string, number>
}

export type RawPackFlow = {
  name: string
  produced_per_min: number
  consumed_per_min: number
  /** Theoretical output of every machine whose recipe makes the pack. */
  capacity_per_min: number
  /** Status counts of those machines. */
  statuses: Record<string, number>
  /** Count-weighted freshness in lab inputs (0 to 1). Only set for packs that spoil. */
  freshness?: number
}

export type RawResearchReport = {
  queue: LuaList<RawTech>
  labs: LuaList<RawLabGroup>
  packs: LuaList<RawPackFlow>
  /** Research output counted by the game, with lab productivity. */
  science_per_min: number
  speed_bonus: number
  productivity_bonus: number
  window: string
}

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits

/** Freshness floor, so a nearly spoiled pack doesn't divide need by zero. */
const MIN_FRESHNESS = 0.05

/** Machines making the pack are backed up: labs aren't taking what they make. */
const backedUp = (flow: RawPackFlow) =>
  classifyProducers(flow.produced_per_min, flow.capacity_per_min, flow.statuses) === 'backed_up'

/** Whether labs accept every pack of a tech. */
const accepts = (lab: RawLabGroup, ingredients: ResearchIngredient[]) => {
  const inputs = asArray(lab.inputs)
  return ingredients.every((ingredient) => inputs.includes(ingredient.name))
}

/** Progress per minute the labs could make on a tech, and packs per minute they'd use, if every pack were supplied. */
export function labLoad(
  tech: RawTech,
  labs: RawLabGroup[],
  speedBonus: number,
  productivityBonus: number
) {
  const ingredients = asArray(tech.ingredients)
  const unitSeconds = tech.unit_ticks / TICKS_PER_SECOND
  const need = new Map(ingredients.map((ingredient) => [ingredient.name, 0]))
  let capacity = 0
  // A unit with no time (trigger techs) can't be researched in labs.
  if (unitSeconds <= 0) return { capacity, need }
  for (const lab of labs.filter((group) => accepts(group, ingredients))) {
    // The research speed bonus multiplies with module speed instead of adding to it.
    const cycles =
      (lab.count * lab.base_speed * (1 + speedBonus) * (1 + lab.module_speed) * 60) / unitSeconds
    capacity += cycles * (1 + productivityBonus + lab.module_productivity)
    for (const ingredient of ingredients) {
      need.set(
        ingredient.name,
        (need.get(ingredient.name) ?? 0) + cycles * ingredient.amount * lab.drain
      )
    }
  }
  return { capacity, need }
}

/** Lowest share of what labs need that a pack flow covers, at most 1. */
function coverage(need: Map<string, number>, flow: (pack: string) => number) {
  let share = 1
  for (const [pack, needed] of need) if (needed > 0) share = Math.min(share, flow(pack) / needed)
  return share
}

/** A pack of the current tech with unrounded rates. */
type PackLoad = {
  name: string
  amount: number
  need: number
  supply: number
  consumed: number
  starved: number
  /** Measured production. `supply` can be higher when producers are backed up. */
  produced: number
  freshness: number | undefined
}

/** The pack with the lowest share of what labs need, among packs they use. */
function lowestShare(packs: PackLoad[], share: (pack: PackLoad) => number) {
  return packs
    .filter((pack) => pack.need > 0)
    .reduce<PackLoad | undefined>(
      (lowest, pack) => (!lowest || share(pack) < share(lowest) ? pack : lowest),
      undefined
    )
}

/** The pack the most labs miss, then the lowest consumed / need. */
function mostMissed(packs: PackLoad[]) {
  return packs
    .filter((pack) => pack.need > 0)
    .reduce<PackLoad | undefined>((worst, pack) => {
      if (!worst) return pack
      if (pack.starved !== worst.starved) return pack.starved > worst.starved ? pack : worst
      return pack.consumed / pack.need < worst.consumed / worst.need ? pack : worst
    }, undefined)
}

type LimitInput = {
  tech: RawTech | undefined
  capacity: number
  /** Measured progress per minute. */
  rate: number
  /** Progress per minute if every pack were delivered, bound by production. */
  headroom: number
  packs: PackLoad[]
  labsTotal: number
  unpowered: number
}

function researchLimit({
  tech,
  capacity,
  rate,
  headroom,
  packs,
  labsTotal,
  unpowered,
}: LimitInput): ResearchLimit {
  if (!tech) return { kind: 'idle', message: 'Nothing being researched' }
  if (capacity <= 0) {
    const names = asArray(tech.ingredients).map((ingredient) => ingredient.name)
    return {
      kind: 'no_labs',
      message: `No lab can research ${tech.name} (needs ${names.join(', ')})`,
    }
  }
  if (unpowered > labsTotal / 2) {
    return { kind: 'power', message: `${unpowered} of ${labsTotal} labs have no or low power` }
  }
  const supplyShare = (pack: PackLoad) => pack.supply / pack.need
  // Packs are produced but labs don't get them: the measured rate lags what production allows.
  const delivery = rate < headroom * PACK_TOLERANCE
  const production = !delivery && headroom < capacity * PACK_TOLERANCE
  const culprit = delivery
    ? mostMissed(packs)
    : production
      ? lowestShare(packs, supplyShare)
      : undefined
  if (culprit) {
    const need = Math.round(culprit.need)
    const supply = Math.round(culprit.supply)
    const short = Math.round(culprit.need - culprit.supply)
    const also = production
      ? packs
          .filter(
            (pack) =>
              pack !== culprit &&
              pack.need > 0 &&
              supplyShare(pack) <= supplyShare(culprit) * ALSO_SHORT_MARGIN
          )
          .sort((left, right) => supplyShare(left) - supplyShare(right))
          .map((pack) => pack.name)
      : []
    let message: string
    if (production) {
      const others = also.length > 0 ? ` and ${also.length} other packs` : ''
      const waiting =
        culprit.starved > 0 ? `, ${culprit.starved} of ${labsTotal} labs waiting on it` : ''
      message = `${culprit.name}${others}: labs need ${need}/min, supply is ${supply}/min (${short}/min short)${waiting}`
    } else {
      const labsText =
        culprit.starved > 0
          ? `${culprit.starved} of ${labsTotal} labs have none`
          : 'labs still run short now and then'
      const next =
        headroom < capacity * PACK_TOLERANCE ? lowestShare(packs, supplyShare) : undefined
      const then = next && next !== culprit ? ` (then ${next.name} production limits it)` : ''
      const fresh =
        culprit.freshness !== undefined && culprit.freshness < 1
          ? ` at ${Math.round(culprit.freshness * 100)}% freshness`
          : ''
      const produced = Math.round(culprit.produced)
      const capacityText =
        culprit.supply > culprit.produced ? ` (its machines can make ${supply}/min)` : ''
      message =
        culprit.supply >= culprit.need
          ? `${culprit.name}: produced ${produced}/min${capacityText}, enough for the ${need}/min labs need${fresh}, but ${labsText} (delivery or spoilage). Fixing it raises research to at most ${Math.round(headroom)}/min${then}`
          : `${culprit.name}: produced ${produced}/min${capacityText} of the ${need}/min labs need${fresh}, and ${labsText}. Fixing delivery raises research to at most ${Math.round(headroom)}/min${then}`
    }
    return {
      kind: 'pack',
      pack: culprit.name,
      also,
      cause: production ? 'production' : 'delivery',
      need_per_min: round(culprit.need),
      supply_per_min: round(culprit.supply),
      starved_labs: culprit.starved,
      labs_total: labsTotal,
      headroom_per_min: round(headroom),
      ...(culprit.freshness !== undefined && { freshness: round(culprit.freshness, 2) }),
      message,
    }
  }
  return {
    kind: 'labs',
    message: 'Science packs keep up. More labs or lab speed would research faster',
  }
}

export function buildResearchReport(raw: RawResearchReport): ResearchReport {
  const queue = asArray(raw.queue)
  const labs = asArray(raw.labs)
  const flows = new Map(asArray(raw.packs).map((pack) => [pack.name, pack]))
  const produced = (pack: string) => flows.get(pack)?.produced_per_min ?? 0
  const consumed = (pack: string) => flows.get(pack)?.consumed_per_min ?? 0
  const freshness = (pack: string) => Math.max(flows.get(pack)?.freshness ?? 1, MIN_FRESHNESS)
  // Backed-up producers could make their full capacity if labs took it.
  const supply = (pack: string) => {
    const flow = flows.get(pack)
    if (!flow) return 0
    return backedUp(flow)
      ? Math.max(flow.produced_per_min, flow.capacity_per_min)
      : flow.produced_per_min
  }
  const load = (tech: RawTech) => {
    const result = labLoad(tech, labs, raw.speed_bonus, raw.productivity_bonus)
    // Stale packs give less research each, so labs use more of them.
    for (const [pack, need] of result.need) result.need.set(pack, need / freshness(pack))
    return result
  }

  let cumulative: number | null = 0
  const techs = queue.map((tech): ResearchTech => {
    const current = tech.progress !== undefined
    const { capacity, need } = load(tech)
    const rate = capacity * coverage(need, current ? consumed : supply)
    const remaining = tech.units * (1 - (tech.progress ?? 0))
    const eta = rate > 0 ? (remaining / rate) * 60 : null
    cumulative = cumulative !== null && eta !== null ? cumulative + eta : null
    return {
      name: tech.name,
      level: tech.level,
      current,
      progress: tech.progress ?? 0,
      units: tech.units,
      units_remaining: Math.round(remaining),
      unit_seconds: tech.unit_ticks / TICKS_PER_SECOND,
      ingredients: asArray(tech.ingredients),
      rate_per_min: round(rate),
      eta_seconds: eta === null ? null : Math.round(eta),
      cumulative_seconds: cumulative === null ? null : Math.round(cumulative),
    }
  })

  const head = queue[0]
  const currentTech = head?.progress !== undefined ? head : undefined
  const currentLoad = currentTech
    ? load(currentTech)
    : { capacity: 0, need: new Map<string, number>() }
  const ingredients = asArray(currentTech?.ingredients)
  // Without a current tech, totals cover every lab.
  const eligible = currentTech ? labs.filter((lab) => accepts(lab, ingredients)) : labs
  const labCount = (status: string) =>
    eligible.reduce((total, lab) => total + (lab.statuses[status] ?? 0), 0)
  const labsTotal = eligible.reduce((total, lab) => total + lab.count, 0)
  const packLoads = ingredients.map((ingredient): PackLoad => ({
    name: ingredient.name,
    amount: ingredient.amount,
    need: currentLoad.need.get(ingredient.name) ?? 0,
    supply: supply(ingredient.name),
    consumed: consumed(ingredient.name),
    starved: eligible.reduce((total, lab) => total + (lab.missing[ingredient.name] ?? 0), 0),
    produced: produced(ingredient.name),
    freshness: flows.get(ingredient.name)?.freshness,
  }))
  const packs = packLoads.map((pack): ResearchPack => {
    const flow = flows.get(pack.name)
    return {
      name: pack.name,
      per_unit: pack.amount,
      need_per_min: round(pack.need),
      produced_per_min: round(pack.produced),
      consumed_per_min: round(pack.consumed),
      capacity_per_min: round(flow?.capacity_per_min ?? 0),
      backed_up: flow ? backedUp(flow) : false,
      shortfall_per_min: round(Math.max(0, pack.need - pack.supply)),
      starved_labs: pack.starved,
      ...(pack.freshness !== undefined && { freshness: round(pack.freshness, 2) }),
    }
  })

  const blockedIndex = techs.findIndex((tech) => tech.eta_seconds === null)
  let blocked: ResearchBlock | null = null
  if (blockedIndex >= 0) {
    const tech = queue[blockedIndex]!
    const { capacity, need } = load(tech)
    const share = (name: string) => supply(name) / need.get(name)!
    const pack =
      capacity > 0
        ? [...need.keys()]
            .filter((name) => need.get(name)! > 0)
            .reduce<string | undefined>(
              (lowest, name) => (!lowest || share(name) < share(lowest) ? name : lowest),
              undefined
            )
        : undefined
    blocked = {
      name: tech.name,
      level: tech.level,
      count: techs.length - blockedIndex,
      ...(pack && { pack }),
    }
  }
  const prefix = blockedIndex === -1 ? techs.length : blockedIndex

  return {
    queue: techs,
    limit: researchLimit({
      tech: currentTech,
      capacity: currentLoad.capacity,
      rate: currentLoad.capacity * coverage(currentLoad.need, consumed),
      headroom: currentLoad.capacity * coverage(currentLoad.need, supply),
      packs: packLoads,
      labsTotal,
      unpowered: labCount('no_power') + labCount('low_power'),
    }),
    espm: round(raw.science_per_min),
    spm:
      packLoads.length > 0
        ? round(Math.min(...packLoads.map((pack) => pack.consumed / pack.amount)))
        : null,
    rate_per_min: techs[0]?.current ? techs[0].rate_per_min : 0,
    capacity_per_min: round(currentLoad.capacity),
    labs_working: labCount('working'),
    labs_total: labsTotal,
    queue_seconds: techs[prefix - 1]?.cumulative_seconds ?? null,
    blocked,
    packs,
    labs: labs.map((lab) => ({
      name: lab.name,
      quality: lab.quality,
      count: lab.count,
      statuses: lab.statuses,
      speed: round(lab.base_speed * (1 + raw.speed_bonus) * (1 + lab.module_speed), 3),
      productivity: round(raw.productivity_bonus + lab.module_productivity, 3),
    })),
    window: raw.window,
    note: NOTE,
  }
}
