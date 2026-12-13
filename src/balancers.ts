// Balancer advice from measured belt runs: judges splitter groups and finds belts that would benefit from balancing.
import type {
  BeltAdvice,
  BeltAdviceKind,
  BeltRun,
  BeltSplitter,
  LaneState,
} from './shared/types.ts'

/** Splitters joined by a run up to this many tiles long count as one balancer. */
export const MAX_INTERNAL_RUN = 10
/** Parallel runs at most this many tiles apart side to side are compared. */
export const MAX_PARALLEL_GAP = 3
/** Parallel runs must overlap at least this share of the shorter run. */
export const MIN_PARALLEL_OVERLAP = 0.5

const ORDER: BeltAdviceKind[] = [
  'throughput_limited',
  'not_balancing',
  'uneven_parallel_belts',
  'single_lane',
  'unnecessary',
]
const STARVED: LaneState[] = ['sparse', 'empty']
const FULL: LaneState[] = ['backed_up', 'at_capacity']

/** A measured run with the unit numbers of its first and last belt. */
export type AdviceRun = { run: BeltRun; first: number; last: number }
/**
 * `configured` is true when the splitter has an input or output priority or a filter set.
 * `outside` is true when one of its input or output belts lies outside the measured area.
 */
export type AdviceSplitter = {
  splitter: BeltSplitter
  entity: number
  configured: boolean
  outside: boolean
}
/** `next` maps each belt entity to the entities it feeds. */
export type AdviceInput = {
  runs: AdviceRun[]
  splitters: AdviceSplitter[]
  next: Map<number, Set<number>>
  measured: boolean
}
export type SplitterGroup = {
  splitters: AdviceSplitter[]
  inputs: AdviceRun[]
  outputs: AdviceRun[]
}

const label = (state: LaneState) => state.replaceAll('_', ' ')

/** Disjoint sets over keys, joined with `join`, read with `root`. */
function unionFind<T>(keys: T[]) {
  const parent = new Map(keys.map((key) => [key, key]))
  const root = (key: T): T => {
    let current = key
    while (parent.get(current) !== current) current = parent.get(current)!
    return current
  }
  return { root, join: (left: T, right: T) => parent.set(root(left), root(right)) }
}

/** Splitters joined directly or by short runs, with the runs entering and leaving each group. */
export function splitterGroups(input: AdviceInput): SplitterGroup[] {
  const { runs, splitters, next } = input
  const entities = splitters.map((entry) => entry.entity)
  const sets = unionFind(entities)
  const feeds = (from: number, to: number) => next.get(from)?.has(to) ?? false
  const fedBy = (run: AdviceRun) => entities.filter((entity) => feeds(entity, run.first))
  const feedsInto = (run: AdviceRun) => entities.filter((entity) => feeds(run.last, entity))
  for (const from of entities) {
    for (const to of entities) {
      if (from !== to && feeds(from, to)) sets.join(from, to)
    }
  }
  const internal = new Set<AdviceRun>()
  for (const run of runs) {
    const sources = fedBy(run)
    const targets = feedsInto(run)
    if (run.run.length > MAX_INTERNAL_RUN || !sources.length || !targets.length) continue
    internal.add(run)
    for (const source of sources) {
      for (const target of targets) sets.join(source, target)
    }
  }
  const groups = new Map<number, SplitterGroup>()
  for (const entry of splitters) {
    const key = sets.root(entry.entity)
    const group = groups.get(key) ?? { splitters: [], inputs: [], outputs: [] }
    group.splitters.push(entry)
    groups.set(key, group)
  }
  for (const run of runs) {
    if (internal.has(run)) continue
    for (const key of new Set(feedsInto(run).map(sets.root))) groups.get(key)?.inputs.push(run)
    for (const key of new Set(fedBy(run).map(sets.root))) groups.get(key)?.outputs.push(run)
  }
  return [...groups.values()]
}

function groupVerdict({
  splitters,
  inputs,
  outputs,
}: SplitterGroup): { kind: BeltAdviceKind; message: string } | undefined {
  if (
    !inputs.length ||
    !outputs.length ||
    splitters.some((entry) => entry.configured || entry.outside)
  )
    return undefined
  const inputBacked = inputs.some((entry) => entry.run.state === 'backed_up')
  const starved = outputs.find((entry) => STARVED.includes(entry.run.state))
  if (inputBacked && starved) {
    return {
      kind: 'not_balancing',
      message: `Not balancing: output run #${starved.run.id} is ${label(starved.run.state)} while an input is backed up.`,
    }
  }
  const inputBackedBoth = inputs.some(
    (entry) => entry.run.left.state === 'backed_up' && entry.run.right.state === 'backed_up'
  )
  if (inputBackedBoth && !outputs.some((entry) => FULL.includes(entry.run.state))) {
    return {
      kind: 'throughput_limited',
      message:
        'Inputs are backed up while no output is full, so these splitters may be limiting throughput. Check the design (e.g. a throughput-unlimited balancer).',
    }
  }
  if (inputs.length === 1 && outputs.length === 1) {
    return {
      kind: 'unnecessary',
      message: 'One belt in and one belt out, so this splitter group does nothing.',
    }
  }
  return undefined
}

type Span = { lateral: number; from: number; to: number }

const extent = (values: number[]) =>
  values.reduce(
    (range, value) => ({ min: Math.min(range.min, value), max: Math.max(range.max, value) }),
    { min: Infinity, max: -Infinity }
  )

// A straight run's line: north and south runs share an x, east and west runs share a y.
function spanOf(run: BeltRun): Span | undefined {
  const vertical = run.direction === 0 || run.direction === 8
  if (!vertical && run.direction !== 4 && run.direction !== 12) return undefined
  const lateral = extent(run.points.map((point) => (vertical ? point.x : point.y)))
  if (lateral.max - lateral.min > 0.5) return undefined
  const along = extent(run.points.map((point) => (vertical ? point.y : point.x)))
  return { lateral: lateral.min, from: along.min - 0.5, to: along.max + 0.5 }
}

function parallel(left: BeltRun, leftSpan: Span, right: BeltRun, rightSpan: Span): boolean {
  const item = left.items[0]?.name
  if (left.direction !== right.direction || !item || item !== right.items[0]?.name) return false
  if (Math.abs(leftSpan.lateral - rightSpan.lateral) > MAX_PARALLEL_GAP) return false
  const overlap = Math.min(leftSpan.to, rightSpan.to) - Math.max(leftSpan.from, rightSpan.from)
  const shorter = Math.min(leftSpan.to - leftSpan.from, rightSpan.to - rightSpan.from)
  return overlap >= MIN_PARALLEL_OVERLAP * shorter
}

/** Sets of two or more runs that run side by side carrying the same item. */
export function parallelRunSets(runs: BeltRun[]): BeltRun[][] {
  const sets = unionFind(runs)
  const spans = runs.map(spanOf)
  runs.forEach((left, i) => {
    const leftSpan = spans[i]
    if (!leftSpan) return
    for (let j = i + 1; j < runs.length; j++) {
      const rightSpan = spans[j]
      if (rightSpan && parallel(left, leftSpan, runs[j]!, rightSpan)) sets.join(left, runs[j]!)
    }
  })
  const grouped = new Map<BeltRun, BeltRun[]>()
  for (const run of runs) {
    const key = sets.root(run)
    grouped.set(key, [...(grouped.get(key) ?? []), run])
  }
  return [...grouped.values()].filter((set) => set.length > 1)
}

/**
 * Advice for the measured area: splitter group verdicts, uneven parallel belts, and single-lane runs.
 * Gives nothing when flow wasn't measured.
 */
export function beltAdvice(input: AdviceInput): BeltAdvice[] {
  if (!input.measured) return []
  const advice: BeltAdvice[] = []
  const groups = splitterGroups(input)
  const outputSets = groups.map((group) => new Set(group.outputs.map((entry) => entry.run)))
  for (const group of groups) {
    const verdict = groupVerdict(group)
    if (!verdict) continue
    const anchor = group.splitters[0]!.splitter
    advice.push({
      ...verdict,
      position: anchor.position,
      x: anchor.x,
      y: anchor.y,
      runs: [...new Set([...group.inputs, ...group.outputs].map((entry) => entry.run.id))],
      splitters: group.splitters.map((entry) => entry.splitter.id),
    })
  }
  for (const set of parallelRunSets(input.runs.map((entry) => entry.run))) {
    const backed = set.find((run) => run.state === 'backed_up')
    const starved = set.find((run) => STARVED.includes(run.state))
    if (!backed || !starved) continue
    if (outputSets.some((outputs) => set.every((run) => outputs.has(run)))) continue
    advice.push({
      kind: 'uneven_parallel_belts',
      message: `${set.length} parallel belts of ${backed.items[0]?.name}: run #${backed.id} is backed up while run #${starved.id} is ${label(starved.state)}. A balancer upstream would spread the load.`,
      position: backed.start,
      x: backed.points[0]!.x,
      y: backed.points[0]!.y,
      runs: set.map((run) => run.id),
      splitters: [],
    })
  }
  for (const { run } of input.runs) {
    const [busy, quiet] =
      run.left.state === 'at_capacity' ? [run.left, run.right] : [run.right, run.left]
    // A lane balancer would mix the items of a multi-item run.
    if (run.items.length > 1 || busy.state !== 'at_capacity' || !STARVED.includes(quiet.state))
      continue
    advice.push({
      kind: 'single_lane',
      message: `Run #${run.id} is at capacity on one lane while the other is ${label(quiet.state)}. A lane balancer or loading both lanes would add throughput.`,
      position: run.start,
      x: run.points[0]!.x,
      y: run.points[0]!.y,
      runs: [run.id],
      splitters: [],
    })
  }
  return advice.sort(
    (left, right) =>
      ORDER.indexOf(left.kind) - ORDER.indexOf(right.kind) || left.x - right.x || left.y - right.y
  )
}
