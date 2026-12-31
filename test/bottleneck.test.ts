import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildBottleneckReport,
  MAX_DEPTH,
  type RawBottleneckReport,
  type RawFlow,
  type RawProducer,
  type RawSetup,
  setupText,
} from '../src/bottleneck.ts'
import type { BottleneckReport, ResearchPack, ResearchReport } from '../src/shared/types.ts'

const AUTOMATION = 'automation-science-pack'
const SPACE = 'space-science-pack'
const AGRICULTURAL = 'agricultural-science-pack'

const rate = (name: string, perMin: number, type = 'item') => ({ name, type, per_min: perMin })

type ProducerOverrides = Omit<Partial<RawProducer>, 'setup'> & {
  setup?: Omit<RawSetup, 'outputs'> & Partial<Pick<RawSetup, 'outputs'>>
}

// 10 assemblers making 100 gears/min from 200 plates/min, all working. The setup's per-machine outputs follow the group's.
function producer(overrides: ProducerOverrides = {}): RawProducer {
  const merged = {
    surface: 'nauvis',
    kind: 'crafting' as const,
    recipe: 'iron-gear-wheel',
    count: 10,
    statuses: { working: 10 },
    outputs: [rate('iron-gear-wheel', 100)],
    inputs: [rate('iron-plate', 200)],
    missing: {},
    setup: { machine: 'assembling-machine-2', quality: 'normal', modules: [], beacons: 0 },
    networks: [],
    positions: ['[gps=0,0,nauvis]'],
    starved_positions: [],
    power_positions: [],
    ...overrides,
  }
  const each = merged.outputs.map((output) => ({
    ...output,
    per_min: output.per_min / merged.count,
  }))
  return { ...merged, setup: { outputs: each, ...merged.setup } }
}

const flow = (name: string, produced: number, consumed: number, surface = 'nauvis'): RawFlow => ({
  surface,
  name,
  produced_per_min: produced,
  consumed_per_min: consumed,
})

function raw(overrides: Partial<RawBottleneckReport> = {}): RawBottleneckReport {
  return {
    producers: [],
    flows: [],
    freshness: [],
    surfaces: ['nauvis'],
    window: '10m',
    ...overrides,
  }
}

function pack(name: string, overrides: Partial<ResearchPack> = {}): ResearchPack {
  return {
    name,
    per_unit: 1,
    need_per_min: 189,
    produced_per_min: 0,
    consumed_per_min: 0,
    capacity_per_min: 0,
    backed_up: false,
    shortfall_per_min: 0,
    starved_labs: 0,
    ...overrides,
  }
}

function researchReport(overrides: Partial<ResearchReport> = {}): ResearchReport {
  return {
    queue: [],
    limit: {
      kind: 'labs',
      message: 'Science packs keep up. More labs or lab speed would research faster',
    },
    espm: 100,
    spm: 100,
    rate_per_min: 100,
    capacity_per_min: 100,
    labs_working: 10,
    labs_total: 10,
    queue_seconds: null,
    blocked: null,
    packs: [],
    labs: [
      {
        name: 'lab',
        quality: 'normal',
        count: 10,
        statuses: { working: 10 },
        speed: 1,
        productivity: 0,
      },
    ],
    window: '10m',
    note: '',
    ...overrides,
  }
}

const verdicts = (report: BottleneckReport) =>
  report.chain.map((step) => `${step.verdict}:${step.item}@${step.surface}`)

const gears = { item: 'iron-gear-wheel' }

describe('setupText', () => {
  it('names quality, modules, and beacons', () => {
    assert.equal(
      setupText({
        machine: 'assembling-machine-3',
        quality: 'rare',
        modules: [{ name: 'productivity-module-3', count: 4 }],
        beacons: 8,
        outputs: [],
      }),
      'assembling-machine-3 (rare) with 4 x productivity-module-3 and 8 beacons'
    )
    assert.equal(
      setupText({
        machine: 'stone-furnace',
        quality: 'normal',
        modules: {},
        beacons: 0,
        outputs: {},
      }),
      'stone-furnace'
    )
  })
})

describe('buildBottleneckReport for items', () => {
  it('says machines keep up when there is no rate to check', () => {
    const report = buildBottleneckReport(
      raw({ producers: [producer()], flows: [flow('iron-gear-wheel', 97, 90)] }),
      gears
    )
    assert.deepEqual(verdicts(report), ['ok:iron-gear-wheel@nauvis'])
    assert.equal(report.chain[0]!.fix, 'Pass a rate to check them against a target')
  })

  it('counts the machines to add when the rate is above capacity', () => {
    const report = buildBottleneckReport(
      raw({ producers: [producer()], flows: [flow('iron-gear-wheel', 98, 90)] }),
      { ...gears, rate: 250 }
    )
    assert.deepEqual(verdicts(report), ['under_built:iron-gear-wheel@nauvis'])
    // 150/min more at 10/min per machine.
    assert.equal(report.chain[0]!.fix, 'Add 15 x assembling-machine-2')
  })

  it('blames consumers when a line backs up, even though few machines show full_output', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [producer({ statuses: { working: 6, full_output: 4 } })],
        flows: [flow('iron-gear-wheel', 30, 30)],
      }),
      gears
    )
    assert.deepEqual(verdicts(report), ['backed_up:iron-gear-wheel@nauvis'])
    assert.match(report.chain[0]!.message, /consumers take 30\/min of the 100\/min/)
  })

  it('calls a backed-up line under-built when it could not meet the rate anyway', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [producer({ statuses: { working: 6, full_output: 4 } })],
        flows: [flow('iron-gear-wheel', 30, 30)],
      }),
      { ...gears, rate: 120 }
    )
    assert.deepEqual(verdicts(report), ['under_built:iron-gear-wheel@nauvis'])
  })

  it('names unpowered machines and their network', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [producer({ statuses: { no_power: 8, working: 2 }, networks: [3] })],
        flows: [flow('iron-gear-wheel', 20, 20)],
      }),
      gears
    )
    assert.deepEqual(verdicts(report), ['no_power:iron-gear-wheel@nauvis'])
    assert.match(
      report.chain[0]!.message,
      /8 of 10 machines .* no power or fuel \(electric network 3\)/
    )
  })

  it('follows a starved step into the missing ingredient', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            statuses: { item_ingredient_shortage: 6, working: 4 },
            missing: { 'iron-plate': 6 },
          }),
          producer({
            recipe: 'iron-plate',
            count: 5,
            outputs: [rate('iron-plate', 150)],
            inputs: [rate('iron-ore', 150)],
            setup: { machine: 'stone-furnace', quality: 'normal', modules: [], beacons: 0 },
            statuses: { working: 5 },
          }),
        ],
        flows: [flow('iron-gear-wheel', 40, 40), flow('iron-plate', 148, 140)],
      }),
      gears
    )
    assert.deepEqual(verdicts(report), [
      'starved:iron-gear-wheel@nauvis',
      'under_built:iron-plate@nauvis',
    ])
    // Need: 140 consumed + 6 machines x 20/min missing = 260. 150 from 5 furnaces: add ceil(110 / 30) = 4.
    assert.equal(report.chain[1]!.need_per_min, 260)
    assert.equal(report.chain[1]!.fix, 'Add 4 x stone-furnace')
  })

  it('blames delivery on one surface when the starved ingredient backs up', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            statuses: { item_ingredient_shortage: 6, working: 4 },
            missing: { 'iron-plate': 2 },
          }),
          producer({
            recipe: 'iron-plate',
            count: 5,
            outputs: [rate('iron-plate', 150)],
            inputs: [],
            statuses: { full_output: 3, working: 2 },
            positions: ['[gps=10,0,nauvis]'],
          }),
        ],
        flows: [flow('iron-gear-wheel', 40, 30), flow('iron-plate', 60, 60)],
      }),
      gears
    )
    assert.deepEqual(verdicts(report), [
      'starved:iron-gear-wheel@nauvis',
      'delivery:iron-plate@nauvis',
    ])
    assert.equal(
      report.chain[1]!.fix,
      'Check the belts, inserters, or bots between them (get_belt_flow near [gps=10,0,nauvis])'
    )
  })

  it('blames shipping when enough is made on another surface', () => {
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'vulcanus'],
        flows: [flow('processing-unit', 0, 50), flow('processing-unit', 100, 0, 'vulcanus')],
      }),
      { item: 'processing-unit', surface: 'nauvis', rate: 60 }
    )
    assert.deepEqual(verdicts(report), ['delivery:processing-unit@nauvis'])
    assert.equal(report.chain[0]!.fix, 'Check the rockets, platforms, or trains that bring it here')
  })

  it('names consumer positions on a delivery root across surfaces', () => {
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'vulcanus'],
        producers: [
          producer({
            recipe: 'rocket-part',
            count: 2,
            outputs: [rate('rocket-part', 10)],
            inputs: [rate('processing-unit', 50)],
            positions: ['[gps=5,5,nauvis]'],
          }),
        ],
        flows: [flow('processing-unit', 0, 50), flow('processing-unit', 100, 0, 'vulcanus')],
      }),
      { item: 'processing-unit', surface: 'nauvis', rate: 60 }
    )
    assert.deepEqual(verdicts(report), ['delivery:processing-unit@nauvis'])
    assert.deepEqual(report.chain[0]!.positions, ['[gps=5,5,nauvis]'])
  })

  it('counts machines with the busiest group own rate in mixed setups', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({ outputs: [rate('iron-gear-wheel', 100)] }),
          producer({
            recipe: 'iron-gear-wheel-alt',
            count: 2,
            outputs: [rate('iron-gear-wheel', 60)],
            setup: { machine: 'assembling-machine-3', quality: 'normal', modules: [], beacons: 0 },
            statuses: { working: 2 },
          }),
        ],
        flows: [flow('iron-gear-wheel', 158, 150)],
      }),
      { ...gears, rate: 300 }
    )
    assert.deepEqual(verdicts(report), ['under_built:iron-gear-wheel@nauvis'])
    // Gap 140/min at 10/min per assembling-machine-2.
    assert.equal(report.chain[0]!.fix, 'Add 14 x assembling-machine-2')
  })

  it('counts machines to add with the named setup own rate', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            recipe: 'chemical-science-pack',
            count: 24,
            outputs: [rate('chemical-science-pack', 140.7)],
            inputs: [],
            statuses: { working: 24 },
            setup: {
              machine: 'assembling-machine-2',
              quality: 'normal',
              modules: [],
              beacons: 0,
              outputs: [rate('chemical-science-pack', 4.55)],
            },
          }),
        ],
        flows: [flow('chemical-science-pack', 140, 140)],
      }),
      { item: 'chemical-science-pack', rate: 188.9 }
    )
    // The group averages 5.86/min a machine, but this setup makes 4.55/min: ceil(48.2 / 4.55) = 11.
    const [first] = report.chain
    assert.equal(first!.verdict, 'under_built')
    assert.equal(first!.fix, 'Add 11 x assembling-machine-2')
  })

  it('shows the starved machines positions on a starved step', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            statuses: { item_ingredient_shortage: 6, working: 4 },
            missing: { 'iron-plate': 6 },
            starved_positions: ['[gps=7,7,nauvis]'],
          }),
        ],
        flows: [flow('iron-gear-wheel', 40, 40), flow('iron-plate', 50, 50)],
      }),
      gears
    )
    assert.equal(report.chain[0]!.verdict, 'starved')
    assert.deepEqual(report.chain[0]!.positions, ['[gps=7,7,nauvis]'])
  })

  it('shows the unpowered machines positions on a no_power step', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            statuses: { no_power: 8, working: 2 },
            power_positions: ['[gps=9,9,nauvis]'],
          }),
        ],
        flows: [flow('iron-gear-wheel', 20, 20)],
      }),
      gears
    )
    assert.deepEqual(report.chain[0]!.positions, ['[gps=9,9,nauvis]'])
  })

  it('compares imports with what the source surface can spare', () => {
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'fulgora'],
        producers: [
          producer({
            surface: 'fulgora',
            recipe: 'holmium-plate',
            count: 10,
            outputs: [rate('holmium-plate', 300)],
            inputs: [],
            statuses: { working: 10 },
          }),
        ],
        flows: [flow('holmium-plate', 0, 100), flow('holmium-plate', 300, 250, 'fulgora')],
      }),
      { item: 'holmium-plate', surface: 'nauvis', rate: 100 }
    )
    assert.equal(report.chain[0]!.verdict, 'imported')
    assert.match(report.chain[0]!.message, /fulgora \(300\/min made, 50\/min spare\)/)
    assert.equal(report.chain[1]!.surface, 'fulgora')
    // Fulgora's own 250/min plus the 100/min it must export.
    assert.equal(report.chain[1]!.need_per_min, 350)
  })

  it('lists sources most spare first, with made and spare only when the source uses some', () => {
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'aquilo', 'fulgora', 'vulcanus'],
        flows: [
          flow('holmium-plate', 0, 100),
          flow('holmium-plate', 40, 0, 'aquilo'),
          flow('holmium-plate', 80, 80, 'fulgora'),
          flow('holmium-plate', 200, 150, 'vulcanus'),
        ],
      }),
      { item: 'holmium-plate', surface: 'nauvis', rate: 500 }
    )
    assert.equal(report.chain[0]!.verdict, 'imported')
    assert.equal(
      report.chain[0]!.message,
      'holmium-plate comes from vulcanus (200/min made, 50/min spare), aquilo (40/min), fulgora (80/min made, 0/min spare)'
    )
  })

  it('blames delivery when a source can spare enough', () => {
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'fulgora'],
        flows: [flow('holmium-plate', 0, 100), flow('holmium-plate', 300, 150, 'fulgora')],
      }),
      { item: 'holmium-plate', surface: 'nauvis', rate: 100 }
    )
    assert.deepEqual(verdicts(report), ['delivery:holmium-plate@nauvis'])
  })

  it('blames delivery when a starved ingredient is made elsewhere by backed-up producers', () => {
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'vulcanus'],
        producers: [
          producer({
            statuses: { item_ingredient_shortage: 6, working: 4 },
            missing: { 'iron-plate': 2 },
          }),
          producer({
            surface: 'vulcanus',
            recipe: 'iron-plate',
            count: 5,
            outputs: [rate('iron-plate', 150)],
            inputs: [],
            statuses: { full_output: 3, working: 2 },
          }),
        ],
        flows: [
          flow('iron-gear-wheel', 40, 30),
          flow('iron-plate', 0, 60),
          flow('iron-plate', 60, 20, 'vulcanus'),
        ],
      }),
      gears
    )
    assert.deepEqual(verdicts(report), [
      'starved:iron-gear-wheel@nauvis',
      'imported:iron-plate@nauvis',
      'delivery:iron-plate@vulcanus',
    ])
    assert.equal(report.chain[2]!.fix, 'Check the rockets, platforms, or trains that carry it')
  })

  it('lists an ingredient with low freshness as a finding', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            statuses: { item_ingredient_shortage: 6, working: 4 },
            missing: { 'iron-plate': 6 },
          }),
          producer({
            recipe: 'iron-plate',
            count: 5,
            outputs: [rate('iron-plate', 150)],
            inputs: [],
            statuses: { working: 5 },
          }),
        ],
        flows: [flow('iron-gear-wheel', 40, 40), flow('iron-plate', 148, 140)],
        freshness: [{ surface: 'nauvis', name: 'iron-plate', freshness: 0.3 }],
      }),
      gears
    )
    const stale = report.also.find((finding) => finding.verdict === 'stale')
    assert.equal(stale?.item, 'iron-plate')
    assert.match(stale?.message ?? '', /30% fresh/)
  })

  it('follows an import to the surface that makes it', () => {
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'vulcanus'],
        producers: [
          producer({
            surface: 'vulcanus',
            recipe: 'processing-unit',
            count: 4,
            outputs: [rate('processing-unit', 40)],
            inputs: [],
          }),
        ],
        flows: [flow('processing-unit', 0, 40), flow('processing-unit', 40, 0, 'vulcanus')],
      }),
      { item: 'processing-unit', surface: 'nauvis', rate: 60 }
    )
    assert.deepEqual(verdicts(report), [
      'imported:processing-unit@nauvis',
      'under_built:processing-unit@vulcanus',
    ])
    // 20/min more at 10/min per machine.
    assert.equal(report.chain[1]!.fix, 'Add 2 x assembling-machine-2')
  })

  it('names a byproduct that stalls a multi-output recipe', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            recipe: 'advanced-oil-processing',
            count: 5,
            statuses: { full_output: 5 },
            outputs: [
              rate('heavy-oil', 100, 'fluid'),
              rate('light-oil', 180, 'fluid'),
              rate('petroleum-gas', 220, 'fluid'),
            ],
            inputs: [],
          }),
        ],
        flows: [flow('petroleum-gas', 80, 80), flow('heavy-oil', 40, 2), flow('light-oil', 70, 70)],
      }),
      { item: 'petroleum-gas' }
    )
    assert.deepEqual(verdicts(report), ['byproduct:petroleum-gas@nauvis'])
    assert.match(report.chain[0]!.message, /stalled by heavy-oil backing up \(2 of 40\/min used\)/)
  })

  it('reports depleted drills', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            kind: 'mining',
            recipe: 'iron-ore',
            outputs: [rate('iron-ore', 100)],
            inputs: [],
            statuses: { no_minable_resources: 6, working: 4 },
          }),
        ],
        flows: [flow('iron-ore', 40, 40)],
      }),
      { item: 'iron-ore' }
    )
    assert.deepEqual(verdicts(report), ['depleted:iron-ore@nauvis'])
  })

  it('ends at a raw input with no producer groups', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            recipe: 'sulfur',
            count: 5,
            outputs: [rate('sulfur', 100)],
            inputs: [rate('water', 1000, 'fluid'), rate('petroleum-gas', 1000, 'fluid')],
            statuses: { fluid_ingredient_shortage: 5 },
            missing: { water: 5 },
          }),
        ],
        flows: [flow('sulfur', 10, 10), flow('water', 500, 500)],
      }),
      { item: 'sulfur' }
    )
    assert.deepEqual(verdicts(report), ['starved:sulfur@nauvis', 'raw:water@nauvis'])
  })

  it('skips the item itself when it is one of its own ingredients', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            recipe: 'pentapod-egg',
            count: 5,
            outputs: [rate('pentapod-egg', 10)],
            inputs: [rate('pentapod-egg', 10), rate('nutrients', 100)],
            statuses: { item_ingredient_shortage: 5 },
            missing: { 'pentapod-egg': 4, nutrients: 2 },
          }),
        ],
        flows: [flow('pentapod-egg', 1, 1), flow('nutrients', 500, 500)],
      }),
      { item: 'pentapod-egg' }
    )
    assert.deepEqual(verdicts(report), ['starved:pentapod-egg@nauvis', 'raw:nutrients@nauvis'])
    assert.match(report.chain[0]!.message, /2 of them missing nutrients/)
  })

  it('ends at the item itself when it is the only missing ingredient', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            recipe: 'pentapod-egg',
            count: 5,
            outputs: [rate('pentapod-egg', 10)],
            inputs: [rate('pentapod-egg', 10)],
            statuses: { item_ingredient_shortage: 5 },
            missing: { 'pentapod-egg': 2 },
          }),
        ],
        flows: [flow('pentapod-egg', 1, 1)],
      }),
      { item: 'pentapod-egg' }
    )
    assert.deepEqual(verdicts(report), ['starved:pentapod-egg@nauvis'])
    assert.equal(
      report.chain[0]!.message,
      "5 of 5 machines making pentapod-egg on nauvis are starved, 2 of them missing pentapod-egg itself (it's one of its own ingredients)"
    )
    assert.equal(report.chain[0]!.fix, 'Feed more of the pentapod-egg they make back into them')
  })

  it('names idle statuses', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [producer({ statuses: { disabled_by_control_behavior: 8, working: 2 } })],
        flows: [flow('iron-gear-wheel', 20, 20)],
      }),
      gears
    )
    assert.deepEqual(verdicts(report), ['idle:iron-gear-wheel@nauvis'])
    assert.match(report.chain[0]!.message, /8 of 10 .* idle \(disabled by control behavior 8\)/)
  })

  it('calls producers idle when the big working machine runs below speed', () => {
    const group = (recipe: string, perMin: number, statuses: Record<string, number>) =>
      producer({
        surface: 'gleba',
        recipe,
        count: 1,
        statuses,
        outputs: [rate('nutrients', perMin)],
        inputs: recipe === 'nutrients-from-bioflux' ? [rate('bioflux', 300)] : [],
      })
    const report = buildBottleneckReport(
      raw({
        surfaces: ['gleba'],
        producers: [
          group('nutrients-from-bioflux', 3257, { working: 1 }),
          group('nutrients-from-spoilage', 71, { item_ingredient_shortage: 1 }),
          group('nutrients-from-yumako-mash', 270, { no_fuel: 1 }),
        ],
        flows: [flow('nutrients', 2414, 2406, 'gleba')],
      }),
      { item: 'nutrients', surface: 'gleba' }
    )
    assert.deepEqual(verdicts(report), ['idle:nutrients@gleba'])
    assert.match(report.chain[0]!.message, /run at 67% of their 3598\/min/)
    assert.match(
      report.chain[0]!.message,
      /Most were working at save time, so their inputs arrive unevenly or their output backs up now and then$/
    )
    assert.equal(report.chain[0]!.fix, 'Check what feeds nutrients-from-bioflux: bioflux')
    const unpowered = report.also.find((finding) => finding.verdict === 'no_power')
    assert.match(unpowered!.message, /nutrients/)
    assert.equal(report.also.filter((finding) => finding.verdict === 'no_power').length, 1)
  })

  it('says when nothing makes the item', () => {
    const report = buildBottleneckReport(raw(), { item: 'unobtainium' })
    assert.deepEqual(verdicts(report), ['not_made:unobtainium@null'])
  })

  it('stops at a loop', () => {
    const starved = (item: string, missing: string) =>
      producer({
        recipe: item,
        count: 1,
        outputs: [rate(item, 10)],
        inputs: [rate(missing, 10)],
        statuses: { item_ingredient_shortage: 1 },
        missing: { [missing]: 1 },
      })
    const report = buildBottleneckReport(
      raw({ producers: [starved('alpha', 'beta'), starved('beta', 'alpha')] }),
      { item: 'alpha' }
    )
    assert.deepEqual(verdicts(report), [
      'starved:alpha@nauvis',
      'starved:beta@nauvis',
      'cut_off:alpha@nauvis',
    ])
  })

  it('cuts off a long chain', () => {
    const producers = Array.from({ length: 20 }, (_, i) =>
      producer({
        recipe: `item-${i}`,
        count: 1,
        outputs: [rate(`item-${i}`, 10)],
        inputs: [rate(`item-${i + 1}`, 10)],
        statuses: { item_ingredient_shortage: 1 },
        missing: { [`item-${i + 1}`]: 1 },
      })
    )
    const report = buildBottleneckReport(raw({ producers }), { item: 'item-0' })
    assert.equal(report.chain.length, MAX_DEPTH + 1)
    assert.equal(report.chain.at(-1)!.verdict, 'cut_off')
  })

  it('points the unpowered finding at the power positions', () => {
    const report = buildBottleneckReport(
      raw({
        producers: [
          producer({
            statuses: { working: 9, no_power: 1 },
            positions: ['[gps=1,1,nauvis]'],
            power_positions: ['[gps=2,2,nauvis]'],
          }),
        ],
        flows: [flow('iron-gear-wheel', 95, 95)],
      }),
      gears
    )
    const unpowered = report.also.find((finding) => finding.verdict === 'no_power')
    assert.deepEqual(unpowered?.positions, ['[gps=2,2,nauvis]'])
  })

  it('lists unpowered machines and other surfaces as findings', () => {
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'vulcanus'],
        producers: [
          producer({ statuses: { working: 9, no_power: 1 } }),
          producer({ surface: 'vulcanus', outputs: [rate('iron-gear-wheel', 50)] }),
        ],
        flows: [flow('iron-gear-wheel', 95, 95), flow('iron-gear-wheel', 50, 50, 'vulcanus')],
      }),
      gears
    )
    assert.deepEqual(verdicts(report), ['ok:iron-gear-wheel@nauvis'])
    assert.deepEqual(
      report.also.map((finding) => `${finding.verdict}:${finding.surface}`),
      ['elsewhere:vulcanus', 'no_power:nauvis']
    )
  })
})

describe('buildBottleneckReport for research', () => {
  it('ends at the labs when packs keep up', () => {
    const report = buildBottleneckReport(raw(), { item: 'research' }, researchReport())
    assert.deepEqual(verdicts(report), ['labs:research@null'])
    assert.equal(report.chain[0]!.fix, 'Build more labs, or give them speed modules or beacons')
  })

  it('blames stale delivery when fresh packs would have been enough', () => {
    const research = researchReport({
      limit: {
        kind: 'pack',
        pack: AGRICULTURAL,
        also: [],
        cause: 'delivery',
        need_per_min: 100,
        supply_per_min: 60,
        starved_labs: 5,
        labs_total: 10,
        headroom_per_min: 60,
        freshness: 0.5,
        message: 'agricultural',
      },
      packs: [pack(AGRICULTURAL, { need_per_min: 100, freshness: 0.5 })],
    })
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'gleba'],
        flows: [flow(AGRICULTURAL, 0, 50), flow(AGRICULTURAL, 60, 0, 'gleba')],
      }),
      { item: 'research' },
      research
    )
    // 60/min covers 100/min at 50% freshness (50/min fresh-equivalent).
    assert.deepEqual(verdicts(report), [
      'research:research@null',
      'stale:agricultural-science-pack@nauvis',
    ])
    assert.equal(
      report.chain[1]!.message,
      'agricultural-science-pack comes from gleba (60/min), enough if it arrived fresh. It arrives 50% fresh, which raises the need to 100/min'
    )
    assert.equal(
      report.chain[1]!.fix,
      'Ship it faster or from closer, use higher quality (it spoils slower), or make more'
    )
  })

  it('blames stale packs made on the labs own surface', () => {
    const research = researchReport({
      limit: {
        kind: 'pack',
        pack: AGRICULTURAL,
        also: [],
        cause: 'delivery',
        need_per_min: 100,
        supply_per_min: 59,
        starved_labs: 5,
        labs_total: 10,
        headroom_per_min: 60,
        freshness: 0.5,
        message: 'agricultural',
      },
      packs: [pack(AGRICULTURAL, { need_per_min: 100, freshness: 0.5 })],
    })
    const report = buildBottleneckReport(
      raw({
        surfaces: ['gleba'],
        producers: [
          producer({
            surface: 'gleba',
            recipe: AGRICULTURAL,
            count: 4,
            outputs: [rate(AGRICULTURAL, 60)],
            inputs: [],
            statuses: { working: 4 },
          }),
        ],
        flows: [flow(AGRICULTURAL, 59, 50, 'gleba')],
      }),
      { item: 'research' },
      research
    )
    assert.deepEqual(verdicts(report), [
      'research:research@null',
      'stale:agricultural-science-pack@gleba',
    ])
    assert.equal(
      report.chain[1]!.message,
      'Machines making agricultural-science-pack on gleba can make 60/min, enough if it arrived fresh. It arrives 50% fresh, which raises the need to 100/min'
    )
    assert.equal(
      report.chain[1]!.fix,
      'Ship it faster or from closer, use higher quality (it spoils slower), or make more'
    )
  })

  it('lists stale rather than under-built when a starved pack step would be enough fresh', () => {
    const research = researchReport({
      limit: {
        kind: 'pack',
        pack: AGRICULTURAL,
        also: [],
        cause: 'production',
        need_per_min: 100,
        supply_per_min: 60,
        starved_labs: 5,
        labs_total: 10,
        headroom_per_min: 0,
        freshness: 0.5,
        message: 'agricultural',
      },
      packs: [pack(AGRICULTURAL, { need_per_min: 100, freshness: 0.5 })],
    })
    const report = buildBottleneckReport(
      raw({
        surfaces: ['gleba'],
        producers: [
          producer({
            surface: 'gleba',
            recipe: AGRICULTURAL,
            count: 4,
            outputs: [rate(AGRICULTURAL, 60)],
            inputs: [rate('bioflux', 80)],
            statuses: { item_ingredient_shortage: 3, working: 1 },
            missing: { bioflux: 3 },
          }),
        ],
        flows: [flow(AGRICULTURAL, 30, 25, 'gleba'), flow('bioflux', 80, 80, 'gleba')],
      }),
      { item: 'research' },
      research
    )
    assert.equal(report.chain[1]!.verdict, 'starved')
    assert.equal(
      report.also.some((finding) => finding.verdict === 'under_built'),
      false
    )
    const stale = report.also.find((finding) => finding.verdict === 'stale')
    assert.equal(stale?.item, AGRICULTURAL)
    assert.equal(
      stale?.message,
      'Machines making agricultural-science-pack on gleba can make 60/min, enough if it arrived fresh. It arrives 50% fresh, which raises the need to 100/min'
    )
  })

  it('maps non-pack limits to a verdict and fix', () => {
    const cases = [
      {
        kind: 'power',
        verdict: 'no_power',
        fix: 'Check the power network the labs are on (get_power_stats)',
      },
      { kind: 'idle', verdict: 'idle', fix: undefined },
      {
        kind: 'no_labs',
        verdict: 'labs',
        fix: 'Build labs that accept every pack of the current tech',
      },
    ] as const
    for (const { kind, verdict, fix } of cases) {
      const report = buildBottleneckReport(
        raw(),
        { item: 'research' },
        researchReport({ limit: { kind, message: kind } })
      )
      assert.deepEqual(verdicts(report), [`${verdict}:research@null`])
      assert.equal(report.chain[0]!.fix, fix)
    }
  })

  it('leaves out other packs whose trace ends fine', () => {
    const research = researchReport({
      limit: {
        kind: 'pack',
        pack: AGRICULTURAL,
        also: [],
        cause: 'production',
        need_per_min: 100,
        supply_per_min: 10,
        starved_labs: 5,
        labs_total: 10,
        headroom_per_min: 0,
        message: 'agricultural',
      },
      packs: [
        pack(AGRICULTURAL, { need_per_min: 100 }),
        pack(AUTOMATION, { need_per_min: 50, shortfall_per_min: 5 }),
      ],
    })
    const report = buildBottleneckReport(
      raw({
        producers: [producer({ recipe: AUTOMATION, outputs: [rate(AUTOMATION, 100)], inputs: [] })],
        flows: [flow(AUTOMATION, 98, 55)],
      }),
      { item: 'research' },
      research
    )
    assert.equal(
      report.also.some((finding) => finding.item === AUTOMATION),
      false
    )
  })

  it('traces the Gigafactory case: agricultural packs from Gleba, plus under-built space science', () => {
    const research = researchReport({
      rate_per_min: 195,
      capacity_per_min: 546,
      labs_working: 7,
      labs_total: 15,
      limit: {
        kind: 'pack',
        pack: AGRICULTURAL,
        also: [],
        cause: 'delivery',
        need_per_min: 305,
        supply_per_min: 164,
        starved_labs: 8,
        labs_total: 15,
        headroom_per_min: 260,
        freshness: 0.62,
        message:
          'agricultural-science-pack: produced 164/min of the 305/min labs need at 62% freshness',
      },
      packs: [
        pack(AUTOMATION, {
          produced_per_min: 68.5,
          consumed_per_min: 67.9,
          capacity_per_min: 270,
          backed_up: true,
        }),
        pack(SPACE, {
          produced_per_min: 89.7,
          consumed_per_min: 67.7,
          capacity_per_min: 90,
          shortfall_per_min: 99.3,
        }),
        pack(AGRICULTURAL, {
          need_per_min: 305,
          produced_per_min: 164,
          consumed_per_min: 124.4,
          shortfall_per_min: 141,
          starved_labs: 8,
          freshness: 0.62,
        }),
      ],
      labs: [
        {
          name: 'biolab',
          quality: 'normal',
          count: 15,
          statuses: { working: 7, missing_science_packs: 8 },
          speed: 22.7,
          productivity: 0.45,
        },
      ],
    })
    const report = buildBottleneckReport(
      raw({
        surfaces: ['nauvis', 'gleba', 'platform-1'],
        producers: [
          producer({
            recipe: AUTOMATION,
            outputs: [rate(AUTOMATION, 270)],
            inputs: [],
            statuses: { working: 6, full_output: 4 },
          }),
          producer({
            surface: 'platform-1',
            recipe: SPACE,
            count: 6,
            outputs: [rate(SPACE, 90)],
            inputs: [],
            setup: { machine: 'assembling-machine-3', quality: 'normal', modules: [], beacons: 0 },
            statuses: { working: 6 },
          }),
          producer({
            surface: 'gleba',
            recipe: AGRICULTURAL,
            count: 2,
            outputs: [rate(AGRICULTURAL, 363)],
            inputs: [rate('bioflux', 120), rate('pentapod-egg', 60)],
            statuses: { item_ingredient_shortage: 1, working: 1 },
            missing: { bioflux: 1 },
          }),
          producer({
            surface: 'gleba',
            recipe: 'bioflux',
            outputs: [rate('bioflux', 290)],
            inputs: [],
          }),
        ],
        flows: [
          flow(AUTOMATION, 68.5, 67.9),
          flow(SPACE, 0, 67.7),
          flow(SPACE, 89.7, 0, 'platform-1'),
          flow(AGRICULTURAL, 0, 124.4),
          flow(AGRICULTURAL, 164, 0, 'gleba'),
          flow('bioflux', 287.9, 284.8, 'gleba'),
        ],
      }),
      { item: 'research' },
      research
    )
    assert.deepEqual(verdicts(report), [
      'research:research@null',
      'imported:agricultural-science-pack@nauvis',
      'starved:agricultural-science-pack@gleba',
      'under_built:bioflux@gleba',
    ])
    assert.equal(report.chain[1]!.freshness, 0.62)
    // Bioflux need: 284.8 consumed + 1 machine x 60/min missing = 344.8. 290 from 10 machines: add ceil(54.8 / 29) = 2.
    assert.equal(report.chain.at(-1)!.fix, 'Add 2 x assembling-machine-2')
    const space = report.also.find((finding) => finding.item === SPACE)
    assert.equal(space?.verdict, 'under_built')
    assert.equal(space?.surface, 'platform-1')
    // 6 machines make 90/min, labs need 189/min: add ceil(99 / 15) = 7.
    assert.equal(space?.fix, 'Add 7 x assembling-machine-3')
    // Labs use 67.9 / 0.62 = 109.5/min of agricultural packs, 124.4/min are consumed.
    const spoiling = report.also.find((finding) => finding.verdict === 'spoiling')
    assert.equal(spoiling?.item, AGRICULTURAL)
    assert.match(spoiling?.message ?? '', /About 14.9\/min of agricultural-science-pack spoils/)
  })
})
