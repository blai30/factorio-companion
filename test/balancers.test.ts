import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  beltAdvice,
  parallelRunSets,
  splitterGroups,
  type AdviceInput,
  type AdviceRun,
  type AdviceSplitter,
} from '../src/balancers.ts'
import type { BeltLane, BeltRun, BeltSplitter, LaneState } from '../src/shared/types.ts'

function lane(state: LaneState): BeltLane {
  return { fill: 0.5, items_per_s: 0, capacity: 90, state }
}

/** Points of a straight south-going run at `x`, from y 0 to 4. */
const column = (x: number) => [0, 1, 2, 3, 4].map((y) => ({ x, y }))

/** A straight south-going run at x = 10 * `id` (far from the others unless `points` says otherwise). */
function run(id: number, state: LaneState, overrides: Partial<BeltRun> = {}): BeltRun {
  return {
    id,
    tier: 'express-transport-belt',
    length: 5,
    start: `[gps=${id * 10},0,nauvis]`,
    end: `[gps=${id * 10},4,nauvis]`,
    points: column(id * 10),
    items: [{ name: 'iron-plate', count: 10 }],
    left: lane(state),
    right: lane(state),
    state,
    imbalance: false,
    direction: 8,
    ...overrides,
  }
}

function splitter(id: number, x = 0, y = 0): BeltSplitter {
  return {
    id,
    position: `[gps=${x},${y},nauvis]`,
    x,
    y,
    tier: 'express-splitter',
    inputs: [],
    outputs: [],
  }
}

/** Run `id` spans entities 10*id to 10*id + 1. */
function entry(belt: BeltRun): AdviceRun {
  return { run: belt, first: belt.id * 10, last: belt.id * 10 + 1 }
}

function plain(id: number, entity: number, configured = false, outside = false): AdviceSplitter {
  return { splitter: splitter(id), entity, configured, outside }
}

function input(
  runs: AdviceRun[],
  splitters: AdviceSplitter[],
  edges: [number, number][],
  measured = true
): AdviceInput {
  const next = new Map<number, Set<number>>()
  for (const [from, to] of edges) next.set(from, (next.get(from) ?? new Set<number>()).add(to))
  return { runs, splitters, next, measured }
}

/** One splitter (entity 500) fed by runs `inputs` and feeding runs `outputs`. */
function oneSplitter(
  inputs: BeltRun[],
  outputs: BeltRun[],
  configured = false,
  outside = false
): AdviceInput {
  const edges: [number, number][] = [
    ...inputs.map((belt): [number, number] => [belt.id * 10 + 1, 500]),
    ...outputs.map((belt): [number, number] => [500, belt.id * 10]),
  ]
  return input([...inputs, ...outputs].map(entry), [plain(1, 500, configured, outside)], edges)
}

const kinds = (advice: AdviceInput) => beltAdvice(advice).map((item) => item.kind)

describe('splitterGroups', () => {
  it("joins splitters linked by a short run and finds the group's inputs and outputs", () => {
    const feed = run(1, 'flowing')
    const inner = run(2, 'flowing', { length: 3 })
    const first = run(3, 'flowing')
    const second = run(4, 'flowing')
    const groups = splitterGroups(
      input(
        [feed, inner, first, second].map(entry),
        [plain(1, 500), plain(2, 501)],
        [
          [11, 500],
          [500, 20],
          [21, 501],
          [501, 30],
          [501, 40],
        ]
      )
    )
    assert.equal(groups.length, 1)
    assert.deepEqual(
      groups[0]?.inputs.map((item) => item.run.id),
      [1]
    )
    assert.deepEqual(groups[0]?.outputs.map((item) => item.run.id).sort(), [3, 4])
  })

  it('keeps splitters apart when the run between them is long', () => {
    const inner = run(2, 'flowing', { length: 20 })
    const groups = splitterGroups(
      input(
        [entry(inner)],
        [plain(1, 500), plain(2, 501)],
        [
          [500, 20],
          [21, 501],
        ]
      )
    )
    assert.equal(groups.length, 2)
  })

  it('joins splitters that feed each other directly', () => {
    const groups = splitterGroups(input([], [plain(1, 500), plain(2, 501)], [[500, 501]]))
    assert.equal(groups.length, 1)
  })
})

describe('group verdicts', () => {
  it("flags a group that isn't balancing", () => {
    assert.deepEqual(
      kinds(
        oneSplitter([run(1, 'backed_up'), run(2, 'flowing')], [run(3, 'sparse'), run(4, 'flowing')])
      ),
      ['not_balancing']
    )
  })

  it('flags a group that limits throughput', () => {
    assert.deepEqual(
      kinds(
        oneSplitter(
          [run(1, 'backed_up'), run(2, 'flowing')],
          [run(3, 'flowing'), run(4, 'flowing')]
        )
      ),
      ['throughput_limited']
    )
  })

  it('calls one belt in and one belt out unnecessary', () => {
    assert.deepEqual(kinds(oneSplitter([run(1, 'flowing')], [run(3, 'flowing')])), ['unnecessary'])
  })

  it('gives no verdict for a group with a configured splitter', () => {
    const setup = oneSplitter(
      [run(1, 'backed_up'), run(2, 'flowing')],
      [run(3, 'sparse'), run(4, 'flowing')],
      true
    )
    assert.deepEqual(kinds(setup), [])
  })

  it('needs both lanes of an input backed up to limit throughput', () => {
    const half = run(1, 'backed_up', { right: lane('flowing') })
    assert.deepEqual(
      kinds(oneSplitter([half, run(2, 'flowing')], [run(3, 'flowing'), run(4, 'flowing')])),
      []
    )
  })

  it('gives no verdict for a group with a splitter at the edge of the area', () => {
    assert.deepEqual(kinds(oneSplitter([run(1, 'flowing')], [run(3, 'flowing')], false, true)), [])
  })

  it('names the starved output run in the not_balancing message', () => {
    const advice = beltAdvice(
      oneSplitter([run(1, 'backed_up'), run(2, 'flowing')], [run(3, 'flowing'), run(4, 'sparse')])
    )
    assert.match(advice[0]?.message ?? '', /#4\b/)
  })

  it('lists a run once when it both enters and leaves a group', () => {
    const loop = run(1, 'flowing', { length: 20 })
    const setup = input(
      [entry(loop)],
      [plain(1, 500)],
      [
        [11, 500],
        [500, 10],
      ]
    )
    const advice = beltAdvice(setup)
    assert.deepEqual(
      advice.map((item) => item.kind),
      ['unnecessary']
    )
    assert.deepEqual(advice[0]?.runs, [1])
  })

  it("stays quiet when inputs aren't backed up and outputs are fine", () => {
    assert.deepEqual(
      kinds(
        oneSplitter([run(1, 'flowing'), run(2, 'flowing')], [run(3, 'flowing'), run(4, 'sparse')])
      ),
      []
    )
  })

  it('gives no verdict for a group with no outputs in the area', () => {
    assert.deepEqual(kinds(oneSplitter([run(1, 'backed_up')], [])), [])
  })
})

describe('parallel belts', () => {
  it('groups close parallel runs carrying the same item', () => {
    const sets = parallelRunSets([
      run(1, 'flowing', { points: column(0) }),
      run(3, 'flowing', { points: column(2) }),
      run(5, 'flowing', { points: column(4) }),
    ])
    assert.deepEqual(
      sets.map((set) => set.map((belt) => belt.id)),
      [[1, 3, 5]]
    )
  })

  it('flags uneven parallel belts', () => {
    const runs = [
      run(1, 'backed_up', { points: column(0) }),
      run(3, 'sparse', { points: column(2) }),
    ]
    assert.deepEqual(kinds(input(runs.map(entry), [], [])), ['uneven_parallel_belts'])
  })

  it('ignores runs too far apart, perpendicular, or carrying a different item', () => {
    assert.deepEqual(
      parallelRunSets([
        run(1, 'flowing', { points: column(0) }),
        run(5, 'flowing', { points: column(4) }),
      ]),
      []
    )
    const sideways = run(3, 'sparse', {
      direction: 4,
      points: [0, 1, 2, 3, 4].map((x) => ({ x, y: 2 })),
    })
    assert.deepEqual(parallelRunSets([run(1, 'backed_up', { points: column(0) }), sideways]), [])
    const copper = run(3, 'sparse', {
      points: column(2),
      items: [{ name: 'copper-plate', count: 4 }],
    })
    assert.deepEqual(parallelRunSets([run(1, 'backed_up', { points: column(0) }), copper]), [])
  })

  it('leaves parallel outputs of one splitter group to not_balancing', () => {
    const outputs = [
      run(3, 'backed_up', { points: column(0) }),
      run(4, 'sparse', { points: column(2) }),
    ]
    assert.deepEqual(kinds(oneSplitter([run(1, 'backed_up'), run(2, 'flowing')], outputs)), [
      'not_balancing',
    ])
  })

  it('does not treat two runs end to end in one column as parallel', () => {
    const below = run(3, 'sparse', { points: [5, 6, 7, 8, 9].map((y) => ({ x: 0, y })) })
    assert.deepEqual(parallelRunSets([run(1, 'backed_up', { points: column(0) }), below]), [])
  })

  it("flags a parallel set that holds one group's outputs plus an unrelated run", () => {
    const outputs = [
      run(3, 'backed_up', { points: column(0) }),
      run(4, 'sparse', { points: column(2) }),
    ]
    const setup = oneSplitter([run(1, 'flowing'), run(2, 'flowing')], outputs)
    const stray = run(5, 'flowing', { points: column(4) })
    assert.deepEqual(kinds({ ...setup, runs: [...setup.runs, entry(stray)] }), [
      'uneven_parallel_belts',
    ])
  })

  it('stays quiet when parallel belts are evenly loaded', () => {
    const runs = [
      run(1, 'flowing', { points: column(0) }),
      run(3, 'flowing', { points: column(2) }),
    ]
    assert.deepEqual(kinds(input(runs.map(entry), [], [])), [])
  })
})

describe('single lane', () => {
  it('flags a run at capacity on one lane', () => {
    const belt = run(1, 'at_capacity', { left: lane('at_capacity'), right: lane('empty') })
    assert.deepEqual(kinds(input([entry(belt)], [], [])), ['single_lane'])
    const full = run(1, 'at_capacity', { left: lane('sparse'), right: lane('at_capacity') })
    assert.deepEqual(kinds(input([entry(full)], [], [])), ['single_lane'])
  })

  it('skips runs that carry more than one item', () => {
    const mixed = run(1, 'at_capacity', {
      left: lane('at_capacity'),
      right: lane('empty'),
      items: [
        { name: 'iron-plate', count: 6 },
        { name: 'copper-plate', count: 4 },
      ],
    })
    assert.deepEqual(kinds(input([entry(mixed)], [], [])), [])
  })

  it('stays quiet when the busy lane is only backed up', () => {
    const belt = run(1, 'backed_up', { left: lane('backed_up'), right: lane('empty') })
    assert.deepEqual(kinds(input([entry(belt)], [], [])), [])
  })

  it('stays quiet when the busy lane is only flowing', () => {
    const belt = run(1, 'flowing', { left: lane('flowing'), right: lane('empty') })
    assert.deepEqual(kinds(input([entry(belt)], [], [])), [])
  })
})

describe('beltAdvice', () => {
  it('orders advice by importance', () => {
    const lonely = run(7, 'at_capacity', {
      left: lane('at_capacity'),
      right: lane('empty'),
      points: [{ x: 100, y: 0 }],
      start: '[gps=100,0,nauvis]',
    })
    const throughput = oneSplitter(
      [run(1, 'backed_up'), run(2, 'flowing')],
      [run(3, 'flowing'), run(4, 'flowing')]
    )
    const advice = beltAdvice({ ...throughput, runs: [...throughput.runs, entry(lonely)] })
    assert.deepEqual(
      advice.map((item) => item.kind),
      ['throughput_limited', 'single_lane']
    )
    assert.deepEqual(advice[0]?.splitters, [1])
  })

  it("gives no advice when flow wasn't measured", () => {
    assert.deepEqual(
      kinds({ ...oneSplitter([run(1, 'backed_up')], [run(3, 'sparse')]), measured: false }),
      []
    )
  })
})
