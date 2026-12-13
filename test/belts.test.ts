import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildBeltReport,
  buildRuns,
  laneMovement,
  laneState,
  MAX_RUNS,
  type RawLane,
  type RawLayout,
  type RawSample,
  type SamplePair,
} from '../src/belts.ts'

// Express belt speed in tiles per tick.
const EXPRESS = 0.09375

function lane(entity: number, line: number, overrides: Partial<RawLane> = {}): RawLane {
  return {
    key: `${entity}:${line}`,
    entity,
    type: 'transport-belt',
    tier: 'express-transport-belt',
    line,
    length: 1,
    speed: EXPRESS,
    x: entity,
    y: 0,
    direction: 8,
    position: `[gps=${entity},0,nauvis]`,
    next: [],
    stacks: 0,
    contents: [],
    ...overrides,
  }
}

/** A belt whose two lanes feed the entity `next`. */
function belt(entity: number, next?: number): RawLane[] {
  return [1, 2].map((line) => lane(entity, line, { next: next === undefined ? [] : [next] }))
}

// Counts default to full stacks of 4.
function sample(tick: number, lanes: Record<string, [number[], number[], number[]?]>): RawSample {
  return {
    tick,
    lanes: Object.fromEntries(
      Object.entries(lanes).map(([key, [ids, positions, counts]]) => [
        key,
        { ids, positions, counts: counts ?? ids.map(() => 4) },
      ])
    ),
  }
}

function layout(lanes: RawLayout['lanes'], overrides: Partial<RawLayout> = {}): RawLayout {
  return {
    surface: 'nauvis',
    center: { x: 0, y: 0 },
    radius: 16,
    stack_size: 4,
    lanes,
    ...overrides,
  }
}

const lanesByKey = (lanes: RawLane[]) => new Map(lanes.map((entry) => [entry.key, entry]))
const entitiesOf = (lanes: RawLane[]) =>
  buildRuns(lanes)
    .map((run) => run.entities)
    .sort((left, right) => left[0]! - right[0]!)

// A full express lane (4 stacks) on belt 1 moving at belt speed for one tick.
const FULL_MOVING: SamplePair = [
  sample(100, {
    '1:1': [
      [1, 2, 3, 4],
      [0.9, 0.65, 0.4, 0.15],
    ],
  }),
  sample(101, {
    '1:1': [
      [1, 2, 3, 4],
      [0.9 - EXPRESS, 0.65 - EXPRESS, 0.4 - EXPRESS, 0.15 - EXPRESS],
    ],
  }),
]

describe('buildRuns', () => {
  it('chains a straight line of belts into one run', () => {
    const runs = buildRuns([...belt(1, 2), ...belt(2, 3), ...belt(3)])
    assert.equal(runs.length, 1)
    assert.deepEqual(runs[0]?.entities, [1, 2, 3])
    assert.deepEqual(
      runs[0]?.left.map((entry) => entry.key),
      ['1:1', '2:1', '3:1']
    )
    assert.deepEqual(
      runs[0]?.right.map((entry) => entry.key),
      ['1:2', '2:2', '3:2']
    )
  })

  it('cuts runs at a splitter and leaves the splitter out', () => {
    const splitter = [1, 2, 3, 4, 5, 6, 7, 8].map((line) =>
      lane(10, line, { type: 'splitter', next: [2] })
    )
    assert.deepEqual(entitiesOf([...belt(1, 10), ...splitter, ...belt(2)]), [[1], [2]])
  })

  it('joins undergrounds into the run', () => {
    const entrance = [1, 2, 3, 4].map((line) =>
      lane(5, line, { type: 'underground-belt', next: [6] })
    )
    const exit = [1, 2].map((line) => lane(6, line, { type: 'underground-belt', next: [7] }))
    assert.deepEqual(entitiesOf([...belt(1, 5), ...entrance, ...exit, ...belt(7)]), [[1, 5, 6, 7]])
  })

  it('starts a new run where another belt side-loads', () => {
    const sideLoader = [1, 2].map((line) => lane(9, line, { next: [2] }))
    assert.deepEqual(entitiesOf([...belt(1, 2), ...belt(2, 3), ...belt(3), ...sideLoader]), [
      [1],
      [2, 3],
      [9],
    ])
  })

  it('cuts runs where the belt speed changes', () => {
    const turbo = [1, 2].map((line) =>
      lane(2, line, { speed: 0.125, tier: 'turbo-transport-belt' })
    )
    assert.deepEqual(entitiesOf([...belt(1, 2), ...turbo]), [[1], [2]])
  })

  it('still returns a loop of belts as one run', () => {
    const runs = buildRuns([...belt(1, 2), ...belt(2, 1)])
    assert.equal(runs.length, 1)
    assert.equal(runs[0]?.entities.length, 2)
  })
})

describe('laneMovement', () => {
  const lanes = lanesByKey([...belt(1, 2), ...belt(2)])

  it('gives no movement for stopped items', () => {
    const result = laneMovement(
      sample(10, {
        '1:1': [
          [1, 2],
          [0.8, 0.55],
        ],
      }),
      sample(11, {
        '1:1': [
          [1, 2],
          [0.8, 0.55],
        ],
      }),
      lanes
    )
    assert.equal(result.movement.get('1:1'), 0)
    assert.equal(result.untracked, 0)
    assert.equal(result.ticks, 1)
  })

  it('sums movement of items moving at belt speed', () => {
    const result = laneMovement(
      sample(10, {
        '1:1': [
          [1, 2],
          [0.8, 0.55],
        ],
      }),
      sample(11, {
        '1:1': [
          [1, 2],
          [0.8 - EXPRESS, 0.55 - EXPRESS],
        ],
      }),
      lanes
    )
    assert.ok(Math.abs((result.movement.get('1:1') ?? 0) - 8 * EXPRESS) < 1e-9)
  })

  it('weights movement by the item count of each stack', () => {
    const result = laneMovement(
      sample(10, {
        '1:1': [
          [1, 2],
          [0.8, 0.55],
          [4, 1],
        ],
      }),
      sample(11, {
        '1:1': [
          [1, 2],
          [0.8 - EXPRESS, 0.55 - EXPRESS],
          [4, 1],
        ],
      }),
      lanes
    )
    assert.ok(Math.abs((result.movement.get('1:1') ?? 0) - 5 * EXPRESS) < 1e-9)
  })

  it('also reports unweighted stack movement', () => {
    const result = laneMovement(
      sample(10, {
        '1:1': [
          [1, 2],
          [0.8, 0.55],
          [4, 1],
        ],
      }),
      sample(11, {
        '1:1': [
          [1, 2],
          [0.8 - EXPRESS, 0.55 - EXPRESS],
          [4, 1],
        ],
      }),
      lanes
    )
    assert.ok(Math.abs((result.stackMovement.get('1:1') ?? 0) - 2 * EXPRESS) < 1e-9)
  })

  it('counts an item crossing onto the next lane by its real movement', () => {
    const result = laneMovement(
      sample(10, { '1:1': [[1], [0.05]] }),
      sample(11, { '2:1': [[1], [1 - (EXPRESS - 0.05)]] }),
      lanes
    )
    assert.ok(Math.abs((result.movement.get('1:1') ?? 0) - 4 * EXPRESS) < 1e-9)
    assert.equal(result.untracked, 0)
  })

  it('counts items that vanish or reappear on an entity that is not fed as untracked', () => {
    const result = laneMovement(
      sample(10, {
        '1:1': [
          [1, 2],
          [0.5, 0.3],
        ],
      }),
      sample(11, { '3:1': [[2], [0.9]] }),
      lanesByKey([...belt(1, 2), ...belt(2), ...belt(3)])
    )
    assert.equal(result.untracked, 2)
    assert.equal(result.movement.get('1:1') ?? 0, 0)
  })

  it('counts an item moving between lines of the same underground entity as a crossing', () => {
    const underground = [1, 2, 3, 4].map((line) =>
      lane(5, line, { type: 'underground-belt', length: line > 2 ? 5 : 1 })
    )
    const result = laneMovement(
      sample(10, { '5:1': [[1], [0.05]] }),
      sample(11, { '5:3': [[1], [5 - (EXPRESS - 0.05)]] }),
      lanesByKey(underground)
    )
    assert.ok(Math.abs((result.movement.get('5:1') ?? 0) - 4 * EXPRESS) < 1e-9)
    assert.equal(result.untracked, 0)
  })

  it('uses the tick difference, at least 1', () => {
    assert.equal(laneMovement(sample(10, {}), sample(13, {}), lanes).ticks, 3)
    assert.equal(laneMovement(sample(10, {}), sample(10, {}), lanes).ticks, 1)
  })
})

describe('laneState', () => {
  it('checks states in order with the spec thresholds', () => {
    assert.equal(laneState(0, 0, 0), 'empty')
    assert.equal(laneState(4, 0.5, 0.049), 'backed_up')
    assert.equal(laneState(4, 0.5, 0.05), 'flowing')
    assert.equal(laneState(1, 0.24, 0), 'sparse')
    assert.equal(laneState(1, 0.24, 0.5), 'sparse')
    assert.equal(laneState(1, 0.25, 0.5), 'flowing')
    assert.equal(laneState(1, 0.25, 0), 'backed_up')
    assert.equal(laneState(4, 1, 0.9), 'at_capacity')
    assert.equal(laneState(4, 1, 0.89), 'flowing')
  })

  it('calls a stopped lane backed up even when an underground reads under 90% full', () => {
    assert.equal(laneState(4, 0.88, 0), 'backed_up')
  })
})

describe('buildBeltReport', () => {
  it('measures flow and capacity with the stack size', () => {
    const lanes = [lane(1, 1, { stacks: 4 }), lane(1, 2)]
    const run = buildBeltReport(layout(lanes), [FULL_MOVING], { ticksAdvanced: 1 }).runs[0]
    assert.equal(run?.left.capacity, 90)
    assert.equal(run?.left.items_per_s, 90)
    assert.equal(run?.left.fill, 1)
    assert.equal(run?.left.state, 'at_capacity')
    assert.equal(run?.right.state, 'empty')
    assert.equal(run?.state, 'at_capacity')
    assert.equal(
      buildBeltReport(layout(lanes, { stack_size: 1 }), [], { ticksAdvanced: 0 }).runs[0]?.left
        .capacity,
      22.5
    )
  })

  it('measures partial stacks by their real item count', () => {
    const partial: SamplePair = [
      sample(100, {
        '1:1': [
          [1, 2, 3, 4],
          [0.9, 0.65, 0.4, 0.15],
          [1, 1, 1, 1],
        ],
      }),
      sample(101, {
        '1:1': [
          [1, 2, 3, 4],
          [0.9 - EXPRESS, 0.65 - EXPRESS, 0.4 - EXPRESS, 0.15 - EXPRESS],
          [1, 1, 1, 1],
        ],
      }),
    ]
    const run = buildBeltReport(layout([lane(1, 1, { stacks: 4 }), lane(1, 2)]), [partial], {
      ticksAdvanced: 1,
    }).runs[0]
    assert.equal(run?.left.items_per_s, 22.5)
    assert.equal(run?.left.capacity, 90)
    assert.equal(run?.left.state, 'at_capacity')
  })

  it('averages flow across sample pairs', () => {
    const stopped: SamplePair = [
      FULL_MOVING[0],
      sample(101, {
        '1:1': [
          [1, 2, 3, 4],
          [0.9, 0.65, 0.4, 0.15],
        ],
      }),
    ]
    const run = buildBeltReport(
      layout([lane(1, 1, { stacks: 4 }), lane(1, 2)]),
      [FULL_MOVING, stopped],
      { ticksAdvanced: 2 }
    ).runs[0]
    assert.equal(run?.left.items_per_s, 45)
  })

  it("caps fill at 1 when stacks exceed the lane's slots", () => {
    const run = buildBeltReport(layout([lane(1, 1, { stacks: 4.2 }), lane(1, 2)]), [], {
      ticksAdvanced: 0,
    }).runs[0]
    assert.equal(run?.left.fill, 1)
  })

  it('flags a backed up lane', () => {
    const stopped: SamplePair = [
      FULL_MOVING[0],
      sample(101, {
        '1:1': [
          [1, 2, 3, 4],
          [0.9, 0.65, 0.4, 0.15],
        ],
      }),
    ]
    assert.equal(
      buildBeltReport(layout([lane(1, 1, { stacks: 4 }), lane(1, 2)]), [stopped], {
        ticksAdvanced: 1,
      }).runs[0]?.state,
      'backed_up'
    )
  })

  it('classifies by fill only and adds a note when no flow was measured', () => {
    const lanes = [lane(1, 1, { stacks: 4 }), lane(1, 2, { stacks: 0.5 }), ...belt(2)]
    const report = buildBeltReport(layout(lanes), [], { ticksAdvanced: 0, measured: false })
    assert.match(
      report.note ?? '',
      /No game time passed between samples \(is the game paused\?\), so flow was not measured\./
    )
    const run = report.runs.find((entry) => entry.start.includes('=1,'))
    assert.equal(run?.left.state, 'flowing')
    assert.equal(run?.right.state, 'sparse')
    assert.equal(report.runs.find((entry) => entry.start.includes('=2,'))?.state, 'empty')
    assert.equal(
      report.runs.some((entry) => entry.state === 'backed_up' || entry.state === 'at_capacity'),
      false
    )
  })

  it('flags imbalance above 50%', () => {
    const pair = (rightFill: number): RawLayout =>
      layout([lane(1, 1, { stacks: 4 }), lane(1, 2, { stacks: rightFill })])
    assert.equal(buildBeltReport(pair(1), [], { ticksAdvanced: 0 }).runs[0]?.imbalance, true)
    assert.equal(buildBeltReport(pair(2), [], { ticksAdvanced: 0 }).runs[0]?.imbalance, false)
  })

  it('ignores imbalance between nearly empty lanes', () => {
    const report = buildBeltReport(layout([lane(1, 1, { stacks: 0.4 }), lane(1, 2)]), [], {
      ticksAdvanced: 0,
    })
    assert.equal(report.runs[0]?.imbalance, false)
  })

  it('uses the average of the two lane lengths as the run length', () => {
    const curve = [lane(1, 1, { length: 1.5 }), lane(1, 2, { length: 0.5 })]
    assert.equal(buildBeltReport(layout(curve), [], { ticksAdvanced: 0 }).runs[0]?.length, 1)
    assert.equal(
      buildBeltReport(layout([lane(1, 1, { length: 1.25 }), lane(1, 2, { length: 1 })]), [], {
        ticksAdvanced: 0,
      }).runs[0]?.length,
      1.1
    )
  })

  it('numbers runs in output order after sorting', () => {
    const stopped: SamplePair = [
      FULL_MOVING[0],
      sample(101, {
        '1:1': [
          [1, 2, 3, 4],
          [0.9, 0.65, 0.4, 0.15],
        ],
      }),
    ]
    const report = buildBeltReport(
      layout([...belt(5), lane(1, 1, { stacks: 4 }), lane(1, 2, { stacks: 4 })]),
      [stopped],
      { ticksAdvanced: 1 }
    )
    assert.deepEqual(
      report.runs.map((run) => run.id),
      [1, 2]
    )
    assert.equal(report.runs[0]?.state, 'backed_up')
    const copper = [
      lane(2, 1, { stacks: 1, contents: [{ name: 'copper-plate', count: 4 }] }),
      lane(2, 2),
    ]
    const filtered = buildBeltReport(layout([...belt(1), ...copper]), [], {
      item: 'copper-plate',
      ticksAdvanced: 0,
    })
    // Ids are assigned over all runs, so the copper run keeps its id from the unfiltered report.
    assert.deepEqual(
      filtered.runs.map((run) => run.id),
      [1]
    )
  })

  it('reports untracked items as the average per sample pair', () => {
    const lost: SamplePair = [
      sample(100, {
        '1:1': [
          [1, 2],
          [0.5, 0.3],
        ],
      }),
      sample(101, {}),
    ]
    const report = buildBeltReport(layout([...belt(1)]), [lost, lost], { ticksAdvanced: 2 })
    assert.equal(report.untracked, 2)
  })

  it('sorts problems first and caps the run count', () => {
    const many = Array.from({ length: MAX_RUNS + 1 }, (_, i) => belt(i + 1)).flat()
    const capped = buildBeltReport(layout(many), [], { ticksAdvanced: 0 })
    assert.equal(capped.runs.length, MAX_RUNS)
    assert.match(capped.note ?? '', /200 of 201/)
    const stopped: SamplePair = [
      FULL_MOVING[0],
      sample(101, {
        '1:1': [
          [1, 2, 3, 4],
          [0.9, 0.65, 0.4, 0.15],
        ],
      }),
    ]
    const mixed = buildBeltReport(
      layout([...belt(5), lane(1, 1, { stacks: 4 }), lane(1, 2, { stacks: 4 })]),
      [stopped],
      { ticksAdvanced: 1 }
    )
    assert.equal(mixed.runs[0]?.state, 'backed_up')
    assert.deepEqual(mixed.state_counts, { backed_up: 1, empty: 1 })
  })

  it('filters runs by item and reports the top items', () => {
    const lanes = [
      lane(1, 1, { stacks: 2, contents: [{ name: 'iron-plate', count: 8 }] }),
      lane(1, 2, {
        stacks: 1,
        contents: [
          { name: 'copper-plate', count: 4 },
          { name: 'iron-plate', count: 2 },
        ],
      }),
      ...belt(2),
    ]
    const report = buildBeltReport(layout(lanes), [], { item: 'copper-plate', ticksAdvanced: 0 })
    assert.equal(report.runs.length, 1)
    assert.deepEqual(report.runs[0]?.items, [
      { name: 'iron-plate', count: 10 },
      { name: 'copper-plate', count: 4 },
    ])
  })

  it('reports splitters by belt and normalizes empty lists', () => {
    const splitter = [1, 2, 3, 4, 5, 6, 7, 8].map((line) =>
      lane(10, line, { type: 'splitter', x: 3.5, y: 2 })
    )
    const report = buildBeltReport(layout(splitter), [], { ticksAdvanced: 0 })
    assert.equal(report.splitters.length, 1)
    assert.equal(report.splitters[0]?.inputs.length, 2)
    assert.equal(report.splitters[0]?.outputs.length, 2)
    assert.deepEqual(
      buildBeltReport(layout({}, { note: 'No belts in this area.' }), [], { ticksAdvanced: 0 })
        .runs,
      []
    )
  })

  it('adds run direction, splitter ids, and advice', () => {
    const splitter = [1, 2, 3, 4, 5, 6, 7, 8].map((line) =>
      lane(10, line, { type: 'splitter', next: [2] })
    )
    const report = buildBeltReport(layout([...belt(1, 10), ...splitter, ...belt(2)]), [], {
      ticksAdvanced: 0,
    })
    assert.equal(report.runs[0]?.direction, 8)
    assert.equal(report.splitters[0]?.id, 1)
    // One belt in and one belt out: flow wasn't sampled but measured defaults to true, and both runs are empty.
    assert.deepEqual(
      report.advice.map((item) => item.kind),
      ['unnecessary']
    )
  })

  it('gives no advice for a configured splitter', () => {
    const splitter = [1, 2, 3, 4, 5, 6, 7, 8].map((line) =>
      lane(10, line, { type: 'splitter', next: [2], configured: true })
    )
    const report = buildBeltReport(layout([...belt(1, 10), ...splitter, ...belt(2)]), [], {
      ticksAdvanced: 0,
    })
    assert.deepEqual(report.advice, [])
  })

  it('gives no advice for a splitter at the edge of the area', () => {
    const splitter = [1, 2, 3, 4, 5, 6, 7, 8].map((line) =>
      lane(10, line, { type: 'splitter', next: [2], outside: true })
    )
    const report = buildBeltReport(layout([...belt(1, 10), ...splitter, ...belt(2)]), [], {
      ticksAdvanced: 0,
    })
    assert.deepEqual(report.advice, [])
  })

  it('judges advice on runs outside the item filter and keeps run ids stable', () => {
    const splitter = [1, 2, 3, 4, 5, 6, 7, 8].map((line) =>
      lane(10, line, { type: 'splitter', next: [2] })
    )
    const copper = [
      lane(2, 1, { stacks: 1, contents: [{ name: 'copper-plate', count: 4 }] }),
      lane(2, 2),
    ]
    const layoutLanes = [...belt(1, 10), ...splitter, ...copper]
    const all = buildBeltReport(layout(layoutLanes), [], { ticksAdvanced: 0 })
    const filtered = buildBeltReport(layout(layoutLanes), [], {
      item: 'copper-plate',
      ticksAdvanced: 0,
    })
    assert.equal(filtered.runs.length, 1)
    assert.deepEqual(
      filtered.runs.map((run) => run.id),
      all.runs
        .filter((run) => run.items.some((item) => item.name === 'copper-plate'))
        .map((run) => run.id)
    )
    assert.deepEqual(
      filtered.advice.map((item) => item.kind),
      ['unnecessary']
    )
    assert.deepEqual([...filtered.advice[0]!.runs].sort(), all.runs.map((run) => run.id).sort())
  })

  it('drops advice about runs that the item filter removed', () => {
    const splitter = [1, 2, 3, 4, 5, 6, 7, 8].map((line) =>
      lane(10, line, { type: 'splitter', next: [2] })
    )
    const iron = [
      lane(7, 1, { stacks: 1, contents: [{ name: 'iron-plate', count: 4 }] }),
      lane(7, 2),
    ]
    const report = buildBeltReport(layout([...belt(1, 10), ...splitter, ...belt(2), ...iron]), [], {
      item: 'iron-plate',
      ticksAdvanced: 0,
    })
    assert.deepEqual(report.advice, [])
  })
})
