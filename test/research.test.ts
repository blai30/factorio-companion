import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildResearchReport,
  labLoad,
  type RawLabGroup,
  type RawPackFlow,
  type RawResearchReport,
  type RawTech,
} from '../src/research.ts'
import { classifyProducers } from '../src/shared/types.ts'

const AUTOMATION = { name: 'automation-science-pack', amount: 1 }
const LOGISTIC = { name: 'logistic-science-pack', amount: 1 }
const CHEMICAL = { name: 'chemical-science-pack', amount: 1 }
const ALL_PACKS = [AUTOMATION.name, LOGISTIC.name, CHEMICAL.name]

function rawLab(overrides: Partial<RawLabGroup> = {}): RawLabGroup {
  return {
    name: 'lab',
    quality: 'normal',
    count: 10,
    statuses: { working: 10 },
    base_speed: 1,
    module_speed: 0,
    module_productivity: 0,
    inputs: ALL_PACKS,
    drain: 1,
    missing: {},
    ...overrides,
  }
}

// 600 units of 10 s each.
function rawTech(overrides: Partial<RawTech> = {}): RawTech {
  return {
    name: 'steel-processing',
    level: 1,
    units: 600,
    unit_ticks: 600,
    ingredients: [AUTOMATION, LOGISTIC],
    ...overrides,
  }
}

// Capacity defaults to production with no statuses, so producers count as keeping up.
const flow = (
  name: string,
  produced: number,
  consumed: number,
  extra: Partial<RawPackFlow> = {}
): RawPackFlow => ({
  name,
  produced_per_min: produced,
  consumed_per_min: consumed,
  capacity_per_min: produced,
  statuses: {},
  ...extra,
})

// 10 labs at speed 1 on 10 s units: 60 units/min, 60 of each pack per minute.
function rawReport(overrides: Partial<RawResearchReport> = {}): RawResearchReport {
  return {
    queue: [rawTech({ progress: 0.5 })],
    labs: [rawLab()],
    packs: [flow(AUTOMATION.name, 60, 60), flow(LOGISTIC.name, 60, 60), flow(CHEMICAL.name, 0, 0)],
    science_per_min: 60,
    speed_bonus: 0,
    productivity_bonus: 0,
    window: '10m',
    ...overrides,
  }
}

describe('labLoad', () => {
  it('multiplies the force speed bonus with modules, and applies quality speed and biolab drain', () => {
    const load = labLoad(
      rawTech(),
      [
        rawLab({ module_speed: 0.5 }),
        rawLab({ name: 'biolab', count: 5, base_speed: 2, drain: 0.5 }),
      ],
      0.5,
      0
    )
    // Labs: 10 * 1 * 1.5 * 1.5 * 60 / 10 = 135. Biolabs: 5 * 2 * 1.5 * 60 / 10 = 90.
    assert.equal(load.capacity, 225)
    // Biolabs use half the packs: 135 + 90 * 0.5.
    assert.equal(load.need.get(AUTOMATION.name), 180)
  })

  it('only counts labs that accept every pack of the tech', () => {
    const load = labLoad(
      rawTech(),
      [rawLab(), rawLab({ name: 'small-lab', count: 100, inputs: [AUTOMATION.name] })],
      0,
      0
    )
    assert.equal(load.capacity, 60)
  })
})

describe('buildResearchReport', () => {
  it('reports eSPM from the game and SPM from the least used pack per unit', () => {
    const report = buildResearchReport(
      rawReport({
        queue: [rawTech({ progress: 0.5, ingredients: [AUTOMATION, { ...LOGISTIC, amount: 2 }] })],
        packs: [flow(AUTOMATION.name, 60, 50), flow(LOGISTIC.name, 60, 80)],
        science_per_min: 123.45,
      })
    )
    assert.equal(report.espm, 123.5)
    assert.equal(report.spm, 40)
  })

  it('has no SPM when nothing is being researched', () => {
    const report = buildResearchReport(rawReport({ queue: [], packs: [], science_per_min: 12 }))
    assert.equal(report.espm, 12)
    assert.equal(report.spm, null)
  })

  it('gives a tech with no unit time no capacity and no ETA', () => {
    const report = buildResearchReport(
      rawReport({ queue: [rawTech({ unit_ticks: 0, progress: 0 })] })
    )
    assert.equal(report.capacity_per_min, 0)
    assert.equal(report.queue[0]!.rate_per_min, 0)
    assert.equal(report.queue[0]!.eta_seconds, null)
  })

  it('divides the need for spoilable packs by their freshness', () => {
    const report = buildResearchReport(
      rawReport({
        packs: [flow(AUTOMATION.name, 60, 60, { freshness: 0.5 }), flow(LOGISTIC.name, 60, 60)],
      })
    )
    const automation = report.packs.find((pack) => pack.name === AUTOMATION.name)!
    // 60/min at full capacity, worth half as much research each.
    assert.equal(automation.need_per_min, 120)
    assert.equal(automation.freshness, 0.5)
    assert.equal(report.packs.find((pack) => pack.name === LOGISTIC.name)!.need_per_min, 60)
  })

  it('counts backed-up producers at their capacity, so they are not the limit', () => {
    const report = buildResearchReport(
      rawReport({
        packs: [
          flow(AUTOMATION.name, 30, 30, {
            capacity_per_min: 120,
            statuses: { full_output: 6, working: 4 },
          }),
          flow(LOGISTIC.name, 30, 30, { capacity_per_min: 30, statuses: { working: 10 } }),
        ],
      })
    )
    assert.equal(report.limit.kind, 'pack')
    assert.equal(report.limit.kind === 'pack' && report.limit.pack, LOGISTIC.name)
    assert.deepEqual(report.limit.kind === 'pack' && report.limit.also, [])
    const automation = report.packs.find((pack) => pack.name === AUTOMATION.name)!
    assert.equal(automation.backed_up, true)
    assert.equal(automation.capacity_per_min, 120)
    assert.equal(automation.produced_per_min, 30)
    assert.equal(automation.shortfall_per_min, 0)
  })

  it('says when a delivery-limited pack is also short of what labs need', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [
          rawLab({
            statuses: { working: 5, missing_science_packs: 5 },
            missing: { [LOGISTIC.name]: 5 },
          }),
        ],
        packs: [
          flow(AUTOMATION.name, 30, 30, {
            capacity_per_min: 120,
            statuses: { full_output: 6, working: 4 },
          }),
          flow(LOGISTIC.name, 90, 45, { freshness: 0.5 }),
        ],
      })
    )
    // Need: automation 60, logistic 60 / 0.5 = 120. Measured rate 60 * 45 / 120 = 22.5.
    // Headroom: automation supplies 120 (backed up), logistic 90 / 120 = 0.75, so 45/min.
    assert.equal(
      report.limit.message,
      'logistic-science-pack: produced 90/min of the 120/min labs need at 50% freshness, and 5 of 10 labs have none. Fixing delivery raises research to at most 45/min'
    )
    assert.equal(report.limit.kind === 'pack' && report.limit.freshness, 0.5)
  })

  it('states real production and capacity for a backed-up pack that labs are missing', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [
          rawLab({
            statuses: { working: 5, missing_science_packs: 5 },
            missing: { [AUTOMATION.name]: 5 },
          }),
        ],
        packs: [
          flow(AUTOMATION.name, 30, 30, {
            capacity_per_min: 120,
            statuses: { full_output: 6, working: 4 },
          }),
          flow(LOGISTIC.name, 60, 30),
        ],
      })
    )
    // Need is 60/min each. Backed-up automation counts at its 120/min capacity, so only delivery limits.
    assert.equal(
      report.limit.message,
      'automation-science-pack: produced 30/min (its machines can make 120/min), enough for the 60/min labs need, but 5 of 10 labs have none (delivery or spoilage). Fixing it raises research to at most 60/min'
    )
  })

  it('measures the current rate from the scarcest pack, with productivity', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [rawLab({ module_productivity: 0.1 })],
        productivity_bonus: 0.2,
        packs: [flow(AUTOMATION.name, 60, 60), flow(LOGISTIC.name, 60, 30)],
      })
    )
    // Capacity 60 * 1.3 = 78, logistic covers half of the 60/min labs need.
    assert.equal(report.capacity_per_min, 78)
    assert.equal(report.rate_per_min, 39)
    assert.equal(report.queue[0]!.current, true)
  })

  it('estimates queued techs from production and adds up ETAs', () => {
    const report = buildResearchReport(
      rawReport({
        queue: [
          rawTech({ progress: 0.5 }),
          rawTech({ name: 'plastics', ingredients: [AUTOMATION, LOGISTIC, CHEMICAL] }),
        ],
        packs: [
          flow(AUTOMATION.name, 60, 60),
          flow(LOGISTIC.name, 60, 60),
          flow(CHEMICAL.name, 30, 0),
        ],
      })
    )
    const [current, next] = report.queue
    // 300 units left at 60/min.
    assert.equal(current!.eta_seconds, 300)
    // Chemical covers half: 30/min, 600 units.
    assert.equal(next!.rate_per_min, 30)
    assert.equal(next!.eta_seconds, 1200)
    assert.equal(next!.cumulative_seconds, 1500)
    assert.equal(report.queue_seconds, 1500)
    assert.equal(report.blocked, null)
  })

  it('sums the researchable prefix and names the first blocked tech', () => {
    const report = buildResearchReport(
      rawReport({
        queue: [
          rawTech({ progress: 0.5 }),
          rawTech({ name: 'advanced-circuit' }),
          rawTech({ name: 'plastics', level: 2, ingredients: [AUTOMATION, LOGISTIC, CHEMICAL] }),
          rawTech({ name: 'sulfur' }),
        ],
      })
    )
    // 300 s for the current tech, 600 s for the next, then plastics has no chemical packs.
    assert.equal(report.queue_seconds, 900)
    assert.deepEqual(report.blocked, {
      name: 'plastics',
      level: 2,
      count: 2,
      pack: CHEMICAL.name,
    })
    assert.equal(report.queue[3]!.cumulative_seconds, null)
  })

  it('has no ETA after a tech that nothing can research', () => {
    const report = buildResearchReport(
      rawReport({
        queue: [
          rawTech({ progress: 0 }),
          rawTech({ name: 'plastics', ingredients: [AUTOMATION, LOGISTIC, CHEMICAL] }),
          rawTech({ name: 'advanced-circuit' }),
        ],
      })
    )
    assert.equal(report.queue[1]!.eta_seconds, null)
    assert.equal(report.queue[2]!.eta_seconds, 600)
    assert.equal(report.queue[2]!.cumulative_seconds, null)
    // Only the current tech is ahead of the blocked one.
    assert.equal(report.queue_seconds, 600)
    assert.equal(report.blocked?.name, 'plastics')
    assert.equal(report.blocked?.count, 2)
  })

  it('turns labs into delivery when the measured rate lags production without starved labs', () => {
    const report = buildResearchReport(
      rawReport({ packs: [flow(AUTOMATION.name, 60, 60), flow(LOGISTIC.name, 60, 30)] })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.pack, LOGISTIC.name)
    assert.equal(report.limit.cause, 'delivery')
    assert.equal(report.limit.starved_labs, 0)
    assert.equal(report.limit.headroom_per_min, 60)
    assert.match(report.limit.message, /Fixing it raises research to at most 60\/min$/)
  })

  it('says what limits research once delivery is fixed', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [
          rawLab({
            statuses: { working: 6, missing_science_packs: 4 },
            missing: { [LOGISTIC.name]: 4 },
          }),
        ],
        packs: [flow(AUTOMATION.name, 30, 30), flow(LOGISTIC.name, 60, 20)],
      })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.pack, LOGISTIC.name)
    assert.equal(report.limit.cause, 'delivery')
    assert.equal(report.limit.headroom_per_min, 30)
    assert.match(
      report.limit.message,
      /at most 30\/min \(then automation-science-pack production limits it\)$/
    )
  })

  it('reports the production-bound rate as headroom for production limits', () => {
    const report = buildResearchReport(
      rawReport({ packs: [flow(AUTOMATION.name, 40, 40), flow(LOGISTIC.name, 60, 60)] })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.cause, 'production')
    assert.equal(report.limit.headroom_per_min, 40)
  })

  it('only counts labs that accept the current packs for totals, power, and starved labs', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [
          rawLab(),
          rawLab({
            name: 'small-lab',
            count: 100,
            inputs: [AUTOMATION.name],
            statuses: { no_power: 80, missing_science_packs: 20 },
            missing: { [AUTOMATION.name]: 20 },
          }),
        ],
      })
    )
    assert.equal(report.labs_total, 10)
    assert.equal(report.labs_working, 10)
    assert.equal(report.limit.kind, 'labs')
    assert.equal(report.packs[0]!.starved_labs, 0)
    assert.equal(report.labs.length, 2)
  })

  it('is not a power limit when exactly half the labs are unpowered', () => {
    const report = buildResearchReport(
      rawReport({ labs: [rawLab({ statuses: { no_power: 3, low_power: 2, working: 5 } })] })
    )
    assert.equal(report.limit.kind, 'labs')
  })

  it('does not call a pack short at exactly the tolerance', () => {
    const report = buildResearchReport(
      rawReport({ packs: [flow(AUTOMATION.name, 57, 57), flow(LOGISTIC.name, 60, 60)] })
    )
    assert.equal(report.limit.kind, 'labs')
  })

  it('names the pack with the worst coverage and the labs waiting on it', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [
          rawLab({
            statuses: { working: 6, missing_science_packs: 4 },
            missing: { [LOGISTIC.name]: 4 },
          }),
        ],
        packs: [flow(AUTOMATION.name, 50, 50), flow(LOGISTIC.name, 30, 30)],
      })
    )
    assert.equal(report.limit.kind, 'pack')
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.pack, LOGISTIC.name)
    assert.equal(report.limit.need_per_min, 60)
    assert.equal(report.limit.supply_per_min, 30)
    assert.equal(report.limit.starved_labs, 4)
    assert.equal(report.limit.labs_total, 10)
    assert.equal(report.limit.cause, 'production')
    assert.match(report.limit.message, /30\/min short/)
    const logistic = report.packs.find((pack) => pack.name === LOGISTIC.name)!
    assert.equal(logistic.shortfall_per_min, 30)
    assert.equal(logistic.starved_labs, 4)
    assert.equal(report.labs_working, 6)
  })

  it('blames production over starved labs when production is the cap', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [
          rawLab({
            statuses: { working: 6, missing_science_packs: 4 },
            missing: { [LOGISTIC.name]: 4 },
          }),
        ],
        packs: [flow(AUTOMATION.name, 40, 40), flow(LOGISTIC.name, 60, 60)],
      })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.pack, AUTOMATION.name)
    assert.equal(report.limit.cause, 'production')
    assert.equal(report.limit.starved_labs, 0)
    assert.doesNotMatch(report.limit.message, /waiting on it/)
  })

  it('blames delivery on the pack most labs miss, else the lowest consumed share', () => {
    const missing = rawReport({
      labs: [
        rawLab({
          statuses: { working: 6, missing_science_packs: 4 },
          missing: { [AUTOMATION.name]: 1, [LOGISTIC.name]: 3 },
        }),
      ],
      packs: [flow(AUTOMATION.name, 60, 30), flow(LOGISTIC.name, 60, 40)],
    })
    const starved = buildResearchReport(missing).limit
    assert.ok(starved.kind === 'pack')
    assert.equal(starved.cause, 'delivery')
    assert.equal(starved.pack, LOGISTIC.name)
    assert.equal(starved.starved_labs, 3)
    assert.deepEqual(starved.also, [])
    const none = buildResearchReport({ ...missing, labs: [rawLab()] }).limit
    assert.ok(none.kind === 'pack')
    assert.equal(none.pack, AUTOMATION.name)
  })

  it('lists the other packs within 10% of the worst coverage, and no others', () => {
    const report = buildResearchReport(
      rawReport({
        queue: [rawTech({ progress: 0.5, ingredients: [AUTOMATION, LOGISTIC, CHEMICAL] })],
        packs: [
          flow(AUTOMATION.name, 30, 30),
          flow(LOGISTIC.name, 32, 32),
          flow(CHEMICAL.name, 36, 36),
        ],
      })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.pack, AUTOMATION.name)
    // 32 / 30 is within 1.1, 36 / 30 is not.
    assert.deepEqual(report.limit.also, [LOGISTIC.name])
    assert.match(report.limit.message, /^automation-science-pack and 1 other packs: /)
  })

  it('names a Gigafactory-like case: six short packs, one near-full pack with starved labs', () => {
    const six = Array.from({ length: 6 }, (_, i) => `pack-${i}`)
    const agricultural = 'agricultural-science-pack'
    const ingredients = [...six, agricultural].map((name) => ({ name, amount: 1 }))
    // 10 labs on 10 s units need 60 of each. Six packs cover 0.36 to 0.4, agricultural 0.87.
    const supplies = [21.6, 22.8, 23.4, 23.6, 22.2, 23]
    const report = buildResearchReport(
      rawReport({
        queue: [rawTech({ progress: 0.5, ingredients })],
        labs: [
          rawLab({
            inputs: [...six, agricultural],
            statuses: { working: 5, missing_science_packs: 5 },
            missing: { [agricultural]: 5 },
          }),
        ],
        packs: [
          ...six.map((name, i) => flow(name, supplies[i]!, supplies[i]!)),
          flow(agricultural, 52, 52),
        ],
      })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.cause, 'production')
    assert.equal(report.limit.pack, 'pack-0')
    assert.equal(report.limit.also.length, 5)
    assert.ok(!report.limit.also.includes(agricultural))
    assert.equal(report.limit.starved_labs, 0)
    assert.match(
      report.limit.message,
      /^pack-0 and 5 other packs: labs need 60\/min, supply is 22\/min \(38\/min short\)$/
    )
  })

  it('adds the waiting-labs clause when the chosen pack has starved labs', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [
          rawLab({
            statuses: { working: 6, missing_science_packs: 4 },
            missing: { [LOGISTIC.name]: 4 },
          }),
        ],
        packs: [flow(AUTOMATION.name, 50, 50), flow(LOGISTIC.name, 30, 30)],
      })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.match(report.limit.message, /\(30\/min short\), 4 of 10 labs waiting on it$/)
  })

  it('picks the lowest coverage when no lab is starved', () => {
    const report = buildResearchReport(
      rawReport({ packs: [flow(AUTOMATION.name, 40, 40), flow(LOGISTIC.name, 55, 55)] })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.pack, AUTOMATION.name)
    assert.equal(report.limit.cause, 'production')
    assert.equal(report.limit.starved_labs, 0)
  })

  it('counts starved labs only for the chosen pack', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [
          rawLab({
            statuses: { working: 6, missing_science_packs: 4 },
            missing: { [AUTOMATION.name]: 2, [LOGISTIC.name]: 2 },
          }),
        ],
        packs: [flow(AUTOMATION.name, 50, 50), flow(LOGISTIC.name, 30, 30)],
      })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.pack, LOGISTIC.name)
    assert.equal(report.limit.cause, 'production')
    assert.equal(report.limit.starved_labs, 2)
  })

  it('compares unrounded rates against the tolerance', () => {
    // 56.96 / 60 is under 0.95 but rounds to 57.0, which would pass.
    const report = buildResearchReport(
      rawReport({ packs: [flow(AUTOMATION.name, 56.96, 57), flow(LOGISTIC.name, 60, 60)] })
    )
    assert.ok(report.limit.kind === 'pack')
    assert.equal(report.limit.cause, 'production')
  })

  it('blames the labs when packs keep up', () => {
    assert.equal(buildResearchReport(rawReport()).limit.kind, 'labs')
    // 58 of 60 is within the tolerance.
    const close = rawReport({
      packs: [flow(AUTOMATION.name, 58, 58), flow(LOGISTIC.name, 60, 60)],
    })
    assert.equal(buildResearchReport(close).limit.kind, 'labs')
    // Production and the measured rate both near capacity.
    const near = rawReport({
      packs: [flow(AUTOMATION.name, 59, 58), flow(LOGISTIC.name, 60, 59)],
    })
    assert.equal(buildResearchReport(near).limit.kind, 'labs')
  })

  it('blames power when most labs are unpowered', () => {
    const report = buildResearchReport(
      rawReport({ labs: [rawLab({ statuses: { no_power: 4, low_power: 2, working: 4 } })] })
    )
    assert.equal(report.limit.kind, 'power')
    assert.match(report.limit.message, /6 of 10/)
  })

  it('reports no labs when none accept the packs', () => {
    const report = buildResearchReport(rawReport({ labs: [] }))
    assert.equal(report.limit.kind, 'no_labs')
    assert.equal(report.capacity_per_min, 0)
    assert.equal(report.queue[0]!.eta_seconds, null)
    assert.equal(report.queue_seconds, null)
    assert.deepEqual(report.blocked, { name: 'steel-processing', level: 1, count: 1 })
  })

  it('is idle with nothing queued, including empty Lua tables', () => {
    const report = buildResearchReport(rawReport({ queue: {}, labs: {}, packs: {} }))
    assert.equal(report.limit.kind, 'idle')
    assert.deepEqual(report.queue, [])
    assert.deepEqual(report.packs, [])
    assert.equal(report.rate_per_min, 0)
    assert.equal(report.queue_seconds, null)
    assert.match(report.note, /window/)
  })

  it('summarizes lab groups with their effective speed and productivity', () => {
    const report = buildResearchReport(
      rawReport({
        labs: [rawLab({ module_speed: 0.4, module_productivity: 0.1 })],
        speed_bonus: 0.6,
        productivity_bonus: 0.1,
      })
    )
    assert.deepEqual(report.labs[0], {
      name: 'lab',
      quality: 'normal',
      count: 10,
      statuses: { working: 10 },
      speed: 2.24,
      productivity: 0.2,
    })
  })
})

describe('classifyProducers', () => {
  it('is busy at exactly 90% of capacity', () => {
    assert.equal(classifyProducers(90, 100, { no_power: 5 }), 'busy')
    assert.notEqual(classifyProducers(89, 100, {}), 'busy')
  })

  it('reports each blocking status as the top state', () => {
    assert.equal(classifyProducers(0, 100, { no_power: 2 }), 'power')
    assert.equal(classifyProducers(0, 100, { no_minable_resources: 2 }), 'depleted')
    assert.equal(classifyProducers(0, 100, { item_ingredient_shortage: 2 }), 'starved')
    assert.equal(classifyProducers(0, 100, { full_output: 2 }), 'backed_up')
  })

  it('treats silos holding a finished rocket as backed up', () => {
    assert.equal(classifyProducers(0, 100, { waiting_to_launch_rocket: 8 }), 'backed_up')
  })

  it('breaks ties in the order power, depleted, starved, backed_up', () => {
    assert.equal(classifyProducers(0, 100, { no_power: 1, full_output: 1 }), 'power')
    assert.equal(classifyProducers(0, 100, { no_minable_resources: 1, full_output: 1 }), 'depleted')
    assert.equal(
      classifyProducers(0, 100, { item_ingredient_shortage: 1, full_output: 1 }),
      'starved'
    )
  })

  it('is idle below 90% with no blocking statuses', () => {
    assert.equal(classifyProducers(10, 100, { working: 10 }), 'idle')
    assert.equal(classifyProducers(0, 100, { disabled_by_control_behavior: 3 }), 'idle')
  })

  it('needs the blocked weight to match the missing output', () => {
    assert.equal(classifyProducers(50, 100, { working: 9, full_output: 1 }), 'idle')
    assert.equal(classifyProducers(50, 100, { working: 7, full_output: 3 }), 'backed_up')
  })

  it('weights statuses by capacity, so a working big machine is not outvoted', () => {
    const statuses = { working: 3257, item_ingredient_shortage: 71, no_fuel: 270 }
    assert.equal(classifyProducers(2414, 3598, statuses), 'idle')
  })

  it('is never busy at zero capacity', () => {
    assert.equal(classifyProducers(0, 0, { working: 1 }), 'idle')
    assert.equal(classifyProducers(5, 0, {}), 'idle')
  })
})
