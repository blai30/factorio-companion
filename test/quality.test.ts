import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildQualityReport,
  countsText,
  loopYield,
  qualityDistribution,
  type RawFlow,
  type RawGroup,
  type RawQualityReport,
  type RawStock,
  topQuality,
} from '../src/quality.ts'
import type { QualityRule, QualityShare } from '../src/shared/types.ts'

// Vanilla 2.1 rules with legendary not researched (like the dev save).
const RULES: QualityRule[] = [
  {
    name: 'normal',
    level: 0,
    next: 'uncommon',
    next_probability: 1,
    chain_probability: 0.1,
    unlocked: true,
  },
  {
    name: 'uncommon',
    level: 1,
    next: 'rare',
    next_probability: 1,
    chain_probability: 0.1,
    unlocked: true,
  },
  {
    name: 'rare',
    level: 2,
    next: 'epic',
    next_probability: 1,
    chain_probability: 0.1,
    unlocked: true,
  },
  {
    name: 'epic',
    level: 3,
    next: 'legendary',
    next_probability: 1,
    chain_probability: 0.1,
    unlocked: true,
  },
  { name: 'legendary', level: 5, next_probability: 0, chain_probability: 0, unlocked: false },
]
const ALL_UNLOCKED = RULES.map((rule) => ({ ...rule, unlocked: true }))
// Only normal and uncommon researched.
const TWO_TIERS = RULES.map((rule) => ({ ...rule, unlocked: rule.level <= 1 }))

const rate = (name: string, perMin: number, type = 'item') => ({ name, type, per_min: perMin })
const amount = (name: string, value: number, type = 'item') => ({ name, type, amount: value })

function close(actual: number | null | undefined, expected: number, tolerance = 1e-6) {
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) < tolerance,
    `expected ${expected}, got ${actual}`
  )
}

function shares(list: QualityShare[], expected: Record<string, number>) {
  assert.deepEqual(
    list.map((share) => share.quality),
    Object.keys(expected)
  )
  for (const share of list) close(share.share, expected[share.quality]!)
}

// 2 assemblers making 120 electronic circuits/min with no quality.
function group(overrides: Partial<RawGroup> = {}): RawGroup {
  return {
    surface: 'nauvis',
    kind: 'crafting',
    recipe: 'electronic-circuit',
    tier: 'normal',
    recycler: false,
    count: 2,
    statuses: { working: 2 },
    quality: 0,
    productivity: 0,
    outputs: [rate('electronic-circuit', 120)],
    inputs: [rate('copper-cable', 360), rate('iron-plate', 120)],
    ingredients: [amount('iron-plate', 1), amount('copper-cable', 3)],
    products: [amount('electronic-circuit', 1)],
    machines: [{ name: 'assembling-machine-3', quality: 'normal', count: 2 }],
    modules: [],
    positions: ['[gps=0,0,nauvis]'],
    ...overrides,
  }
}

// 4 recyclers on electronic-circuit-recycling with quality modules.
function recycler(overrides: Partial<RawGroup> = {}): RawGroup {
  return group({
    recipe: 'electronic-circuit-recycling',
    recycler: true,
    count: 4,
    statuses: { working: 4 },
    quality: 0.1,
    outputs: [rate('copper-cable', 90), rate('iron-plate', 30)],
    inputs: [rate('electronic-circuit', 120)],
    ingredients: [amount('electronic-circuit', 1)],
    products: [amount('iron-plate', 0.25), amount('copper-cable', 0.75)],
    machines: [{ name: 'recycler', quality: 'normal', count: 4 }],
    modules: [{ name: 'quality-module-3', quality: 'normal', count: 16 }],
    positions: ['[gps=10,0,nauvis]'],
    ...overrides,
  })
}

const flow = (
  name: string,
  quality: string,
  produced: number,
  overrides: Partial<RawFlow> = {}
): RawFlow => ({
  surface: 'nauvis',
  name,
  quality,
  produced_per_min: produced,
  consumed_per_min: 0,
  lifetime: 0,
  ...overrides,
})

function raw(overrides: Partial<RawQualityReport> = {}): RawQualityReport {
  return {
    rules: RULES,
    groups: [],
    flows: [],
    held: [],
    placed: [],
    wasted: [],
    crafting_speeds: {},
    module_effects: {},
    surfaces: ['nauvis', 'vulcanus'],
    window: '10m',
    ...overrides,
  }
}

describe('qualityDistribution', () => {
  it('moves up one tier with the chance and further tiers with the chain probability, capped at the best unlocked', () => {
    shares(qualityDistribution(RULES, 'normal', 0.112), {
      normal: 0.888,
      uncommon: 0.1008,
      rare: 0.01008,
      epic: 0.00112,
    })
  })

  it('reaches legendary once it is unlocked', () => {
    shares(qualityDistribution(ALL_UNLOCKED, 'normal', 0.112), {
      normal: 0.888,
      uncommon: 0.1008,
      rare: 0.01008,
      epic: 0.001008,
      legendary: 0.000112,
    })
  })

  it('starts at the input tier', () => {
    shares(qualityDistribution(RULES, 'uncommon', 0.1), { uncommon: 0.9, rare: 0.09, epic: 0.01 })
  })

  it('keeps everything at the input tier without a chance', () => {
    shares(qualityDistribution(RULES, 'normal', 0), { normal: 1 })
    shares(qualityDistribution(RULES, 'normal', -0.05), { normal: 1 })
  })
})

describe('topQuality', () => {
  it('is the best quality reachable through unlocked qualities', () => {
    assert.equal(topQuality(RULES), 'epic')
    assert.equal(topQuality(ALL_UNLOCKED), 'legendary')
    assert.equal(topQuality([RULES[0]!]), 'normal')
  })
})

describe('loopYield', () => {
  it('matches a hand-computed craft + recycle loop', () => {
    // Each pass: 0.1 crafts up, 0.9 x 0.25 x 0.1 recycles up, 0.9 x 0.25 x 0.9 = 0.2025 goes around again.
    const tiers = [
      { quality: 'normal', craft_chance: 0.1, productivity: 0, recycle_chance: 0.1 },
      { quality: 'uncommon', craft_chance: 0.1, productivity: 0, recycle_chance: 0.1 },
    ]
    close(loopYield(TWO_TIERS, tiers, 0.25), 0.1225 / 0.7975)
  })

  it('handles a self-recycling loop as crafting with no chance', () => {
    const tiers = [
      { quality: 'normal', craft_chance: 0, productivity: 0, recycle_chance: 0.1 },
      { quality: 'uncommon', craft_chance: 0, productivity: 0, recycle_chance: 0.1 },
    ]
    close(loopYield(TWO_TIERS, tiers, 0.25), 0.025 / 0.775)
  })

  it('handles more than two tiers with productivity', () => {
    const tiers = ALL_UNLOCKED.map((rule) => ({
      quality: rule.name,
      craft_chance: 0.248,
      productivity: 0.5,
      recycle_chance: 0.248,
    }))
    close(loopYield(ALL_UNLOCKED, tiers, 0.25), 0.0245249006, 1e-9)
  })

  it('is null when every pass returns as much as it takes', () => {
    const tiers = [
      { quality: 'normal', craft_chance: 0, productivity: 3, recycle_chance: 0 },
      { quality: 'uncommon', craft_chance: 0, productivity: 3, recycle_chance: 0 },
    ]
    assert.equal(loopYield(TWO_TIERS, tiers, 0.25), null)
  })
})

describe('countsText', () => {
  it('lists counts with quality, most first', () => {
    assert.equal(
      countsText([
        { name: 'electromagnetic-plant', quality: 'normal', count: 2 },
        { name: 'electromagnetic-plant', quality: 'uncommon', count: 7 },
      ]),
      '7x electromagnetic-plant@uncommon, 2x electromagnetic-plant'
    )
  })
})

describe('loops', () => {
  const crafter = group({ quality: 0.1 })

  it('finds a craft + recycle loop and leaves its machines out of the sources', () => {
    const report = buildQualityReport(raw({ rules: TWO_TIERS, groups: [crafter, recycler()] }))
    assert.equal(report.sources.length, 0)
    assert.equal(report.loops.length, 1)
    const loop = report.loops[0]!
    assert.equal(loop.kind, 'craft_recycle')
    assert.equal(loop.item, 'electronic-circuit')
    assert.equal(loop.top, 'uncommon')
    assert.deepEqual(
      loop.tiers.map((tier) => [tier.quality, tier.crafters]),
      [
        ['normal', 2],
        ['uncommon', 0],
      ]
    )
    assert.equal(loop.recyclers.count, 4)
    assert.equal(loop.recyclers.chance, 0.1)
    assert.deepEqual(loop.positions, ['[gps=0,0,nauvis]', '[gps=10,0,nauvis]'])
    // Recycling returns 0.25 iron plate per circuit, and a circuit takes 1: a ratio of 0.25.
    close(loop.yield, 0.1225 / 0.7975)
  })

  it('carries a tier setup up to tiers without machines', () => {
    const report = buildQualityReport(raw({ groups: [crafter, recycler()] }))
    const loop = report.loops[0]!
    assert.deepEqual(
      loop.tiers.map((tier) => [tier.quality, tier.craft_chance]),
      [
        ['normal', 0.1],
        ['uncommon', 0.1],
        ['rare', 0.1],
        ['epic', 0.1],
      ]
    )
    assert.equal(loop.recyclers.chance, 0.1)
    const tiers = loop.tiers.map((tier) => ({
      quality: tier.quality,
      craft_chance: 0.1,
      productivity: 0,
      recycle_chance: 0.1,
    }))
    close(loop.yield, loopYield(RULES, tiers, 0.25)!)
  })

  it('needs a recycler with quality and a machine crafting the item', () => {
    const noQuality = buildQualityReport(raw({ groups: [crafter, recycler({ quality: 0 })] }))
    assert.equal(noQuality.loops.length, 0)
    assert.deepEqual(
      noQuality.sources.map((source) => source.recipe),
      ['electronic-circuit']
    )
    const noCrafter = buildQualityReport(raw({ groups: [recycler()] }))
    assert.equal(noCrafter.loops.length, 0)
    assert.deepEqual(
      noCrafter.sources.map((source) => source.recipe),
      ['electronic-circuit-recycling']
    )
  })

  it('finds a self-recycling loop', () => {
    const ore = recycler({
      recipe: 'iron-ore-recycling',
      outputs: [rate('iron-ore', 15)],
      inputs: [rate('iron-ore', 60)],
      ingredients: [amount('iron-ore', 1)],
      products: [amount('iron-ore', 0.25)],
    })
    const report = buildQualityReport(raw({ rules: TWO_TIERS, groups: [ore] }))
    const loop = report.loops[0]!
    assert.equal(loop.kind, 'self_recycle')
    assert.equal(loop.item, 'iron-ore')
    assert.equal(loop.tiers[0]!.crafters, 0)
    close(loop.yield, 0.025 / 0.775)
  })

  it('lists the item and its ingredients per tier, and the measured top-quality output', () => {
    const report = buildQualityReport(
      raw({
        groups: [crafter, recycler()],
        flows: [
          flow('electronic-circuit', 'normal', 120, { consumed_per_min: 120 }),
          flow('electronic-circuit', 'epic', 0.5),
        ],
      })
    )
    const loop = report.loops[0]!
    assert.deepEqual(loop.tiers[0]!.items, [
      { name: 'electronic-circuit', produced_per_min: 120, consumed_per_min: 120 },
      { name: 'iron-plate', produced_per_min: 0, consumed_per_min: 0 },
      { name: 'copper-cable', produced_per_min: 0, consumed_per_min: 0 },
    ])
    assert.deepEqual(loop.top_per_min, [{ name: 'electronic-circuit', per_min: 0.5 }])
  })

  it('does not stall a tier with items, since recyclers serve every tier', () => {
    const report = buildQualityReport(
      raw({
        groups: [crafter, recycler(), group({ tier: 'uncommon', quality: 0.1 })],
        flows: [flow('electronic-circuit', 'uncommon', 3), flow('electronic-circuit', 'epic', 1)],
      })
    )
    for (const tier of report.loops[0]!.tiers) assert.equal(tier.stall, undefined)
  })

  it('does not stall a tier where only the loop item is present with no crafter', () => {
    const report = buildQualityReport(
      raw({
        groups: [crafter, recycler()],
        flows: [flow('electronic-circuit', 'uncommon', 3)],
        held: [{ surface: 'nauvis', name: 'electronic-circuit', quality: 'uncommon', count: 20 }],
      })
    )
    for (const tier of report.loops[0]!.tiers) assert.equal(tier.stall, undefined)
  })

  it('flags a tier with held ingredients but no crafter', () => {
    const held: RawStock[] = [
      { surface: 'nauvis', name: 'iron-plate', quality: 'uncommon', count: 50 },
    ]
    const report = buildQualityReport(raw({ groups: [crafter, recycler()], held }))
    const stall = report.loops[0]!.tiers[1]!.stall
    assert.equal(stall?.kind, 'missing')
    assert.match(
      stall!.message,
      /No machine crafts electronic-circuit from uncommon ingredients on nauvis/
    )
  })

  it('flags a backed-up or unpowered recycler bank on the loop', () => {
    const backedUp = buildQualityReport(
      raw({ groups: [crafter, recycler({ statuses: { full_output: 4 } })] })
    )
    const loop = backedUp.loops[0]!
    assert.equal(loop.recycler_stall?.kind, 'backed_up')
    assert.match(loop.recycler_stall!.message, /^The recyclers for electronic-circuit on nauvis/)
    assert.equal(loop.tiers[0]!.stall, undefined)
    const unpowered = buildQualityReport(
      raw({ groups: [crafter, recycler({ statuses: { no_power: 4 } })] })
    )
    assert.equal(unpowered.loops[0]!.recycler_stall?.kind, 'no_power')
  })

  it('flags backed-up crafters on their tier', () => {
    const report = buildQualityReport(
      raw({ groups: [group({ quality: 0.1, statuses: { full_output: 2 } }), recycler()] })
    )
    const loop = report.loops[0]!
    assert.equal(loop.tiers[0]!.stall?.kind, 'backed_up')
    assert.equal(loop.recycler_stall, undefined)
  })

  it('flags starved crafters on the normal tier only, and never starved recyclers', () => {
    const starved = { item_ingredient_shortage: 2 }
    const report = buildQualityReport(
      raw({
        groups: [
          group({ quality: 0.1, statuses: starved }),
          group({ tier: 'uncommon', quality: 0.1, statuses: starved }),
          recycler({ statuses: { no_ingredients: 4 } }),
        ],
      })
    )
    const loop = report.loops[0]!
    assert.equal(loop.tiers[0]!.stall?.kind, 'starved')
    assert.equal(loop.tiers[1]!.stall, undefined)
    assert.equal(loop.recycler_stall, undefined)
    const idle = buildQualityReport(
      raw({ groups: [crafter, recycler({ statuses: { no_ingredients: 4 } })] })
    )
    assert.equal(idle.loops[0]!.tiers[0]!.stall, undefined)
    assert.equal(idle.loops[0]!.recycler_stall, undefined)
  })

  it('leaves out crafters of the item whose recipe the recycling does not reverse', () => {
    const foundry = group({
      recipe: 'casting-iron-gear-wheel',
      quality: 0.05,
      outputs: [rate('iron-gear-wheel', 60)],
      ingredients: [amount('molten-iron', 10, 'fluid')],
      products: [amount('iron-gear-wheel', 1)],
      machines: [{ name: 'foundry', quality: 'normal', count: 2 }],
    })
    const assembler = group({
      recipe: 'iron-gear-wheel',
      quality: 0.1,
      outputs: [rate('iron-gear-wheel', 60)],
      ingredients: [amount('iron-plate', 2)],
      products: [amount('iron-gear-wheel', 1)],
    })
    const gears = recycler({
      recipe: 'iron-gear-wheel-recycling',
      ingredients: [amount('iron-gear-wheel', 1)],
      products: [amount('iron-plate', 0.5)],
    })
    const report = buildQualityReport(
      raw({ rules: TWO_TIERS, groups: [foundry, assembler, gears] })
    )
    assert.equal(report.loops.length, 1)
    const loop = report.loops[0]!
    assert.equal(loop.item, 'iron-gear-wheel')
    assert.equal(loop.tiers[0]!.crafters, 2)
    // Recycling returns 0.5 plate per gear, and a gear takes 2 plates: a ratio of 0.25.
    close(loop.yield, 0.1225 / 0.7975)
    assert.deepEqual(
      report.sources.map((source) => source.recipe),
      ['casting-iron-gear-wheel']
    )
  })
})

describe('sources', () => {
  const mall = group({
    recipe: 'productivity-module-3',
    count: 7,
    quality: 0.112,
    outputs: [rate('productivity-module-3', 10)],
    products: [amount('productivity-module-3', 1)],
    machines: [{ name: 'electromagnetic-plant', quality: 'normal', count: 7 }],
    modules: [{ name: 'quality-module-2', quality: 'uncommon', count: 35 }],
  })

  it('lists machines with a quality chance, with the expected and measured output above their tier', () => {
    const report = buildQualityReport(
      raw({
        groups: [mall, group()],
        flows: [
          flow('productivity-module-3', 'normal', 9),
          flow('productivity-module-3', 'uncommon', 0.35, { lifetime: 82 }),
          flow('productivity-module-3', 'rare', 0, { lifetime: 13 }),
        ],
      })
    )
    assert.equal(report.sources.length, 1)
    const source = report.sources[0]!
    assert.equal(source.recipe, 'productivity-module-3')
    assert.equal(source.machines, 7)
    assert.equal(source.machine_text, '7x electromagnetic-plant')
    assert.equal(source.modules_text, '35x quality-module-2@uncommon')
    assert.equal(source.chance, 0.112)
    close(source.expected_per_min, 1.12, 1e-9)
    shares(source.distribution, { normal: 0.888, uncommon: 0.1008, rare: 0.01008, epic: 0.00112 })
    assert.deepEqual(source.measured, [
      { quality: 'uncommon', per_min: 0.35, lifetime: 82 },
      { quality: 'rare', per_min: 0, lifetime: 13 },
    ])
  })

  it('sorts by expected output', () => {
    const big = group({
      recipe: 'speed-module',
      quality: 0.05,
      outputs: [rate('speed-module', 100)],
    })
    const report = buildQualityReport(raw({ groups: [mall, big] }))
    assert.deepEqual(
      report.sources.map((source) => source.recipe),
      ['speed-module', 'productivity-module-3']
    )
  })

  it('keeps only the asked surface', () => {
    const report = buildQualityReport(raw({ groups: [{ ...mall, surface: 'vulcanus' }] }), 'nauvis')
    assert.equal(report.sources.length, 0)
  })

  it('reports the best unlocked quality and says when nothing has quality', () => {
    const report = buildQualityReport(raw())
    assert.equal(report.top, 'epic')
    assert.match(report.note, /^No quality found/)
  })
})

describe('stock', () => {
  const FOUNDRY_SPEEDS = { normal: 4, uncommon: 5.2, rare: 6.4, epic: 7.6, legendary: 10 }
  const SPEED_2 = {
    normal: { speed: 0.3, consumption: 0.6, quality: -0.015 },
    rare: { speed: 0.48, consumption: 0.6, quality: -0.015 },
  }
  // 10 normal foundries making 1000 iron plates/min, running at 95%.
  const busy = group({
    surface: 'vulcanus',
    recipe: 'casting-iron',
    count: 10,
    statuses: { working: 10 },
    outputs: [rate('iron-plate', 1000)],
    machines: [
      { name: 'foundry', quality: 'normal', count: 10, positions: ['[gps=5,5,vulcanus]'] },
    ],
    positions: ['[gps=5,5,vulcanus]'],
  })
  // 4 normal foundries making copper plates at 25%, starved.
  const starved = group({
    surface: 'vulcanus',
    recipe: 'casting-copper',
    count: 4,
    statuses: { item_ingredient_shortage: 4 },
    outputs: [rate('copper-plate', 400)],
    machines: [{ name: 'foundry', quality: 'normal', count: 4 }],
  })
  // Already uncommon: nothing to upgrade.
  const upgraded = group({
    surface: 'vulcanus',
    recipe: 'casting-steel',
    outputs: [rate('steel-plate', 100)],
    machines: [{ name: 'foundry', quality: 'uncommon', count: 2 }],
  })
  // Assemblers with normal speed module 2s, fully busy.
  const circuits = group({ modules: [{ name: 'speed-module-2', quality: 'normal', count: 40 }] })
  const flows = [
    flow('iron-plate', 'normal', 950, { surface: 'vulcanus' }),
    flow('copper-plate', 'normal', 100, { surface: 'vulcanus' }),
    flow('electronic-circuit', 'normal', 120),
  ]
  const held: RawStock[] = [
    { surface: 'nauvis', name: 'foundry', quality: 'uncommon', count: 6 },
    { surface: 'vulcanus', name: 'foundry', quality: 'uncommon', count: 70 },
    { surface: 'nauvis', name: 'speed-module-2', quality: 'rare', count: 27 },
    { surface: 'nauvis', name: 'beacon', quality: 'uncommon', count: 35 },
  ]
  const placed: RawStock[] = [
    { surface: 'vulcanus', name: 'foundry', quality: 'uncommon', count: 3 },
  ]

  const report = buildQualityReport(
    raw({
      groups: [busy, starved, upgraded, circuits],
      flows,
      held,
      placed,
      crafting_speeds: { foundry: FOUNDRY_SPEEDS },
      module_effects: { 'speed-module-2': SPEED_2 },
    })
  )

  it('totals held and placed per item and quality', () => {
    assert.deepEqual(
      report.stock.rows.map((row) => [row.name, row.quality, row.held, row.placed]),
      [
        ['beacon', 'uncommon', 35, 0],
        ['foundry', 'uncommon', 76, 3],
        ['speed-module-2', 'rare', 27, 0],
      ]
    )
    assert.deepEqual(report.stock.rows[1]!.held_on, { nauvis: 6, vulcanus: 70 })
  })

  it('suggests idle quality machines for the busiest lower-quality groups first', () => {
    const foundry = report.stock.upgrades.find((upgrade) => upgrade.name === 'foundry')!
    assert.equal(foundry.kind, 'machine')
    assert.equal(foundry.held, 76)
    assert.deepEqual(
      foundry.targets.map((target) => [
        target.recipe,
        target.state,
        target.utilization,
        target.from,
        target.replace,
      ]),
      [['casting-iron', 'busy', 0.95, 'normal', 10]]
    )
    assert.equal(foundry.targets[0]!.gain, 'crafting speed 4 to 5.2')
    assert.deepEqual(foundry.targets[0]!.positions, ['[gps=5,5,vulcanus]'])
  })

  it('suggests idle quality modules with their effect gain', () => {
    const module = report.stock.upgrades.find((upgrade) => upgrade.name === 'speed-module-2')!
    assert.equal(module.kind, 'module')
    assert.deepEqual(
      module.targets.map((target) => [target.recipe, target.from, target.replace, target.gain]),
      [['electronic-circuit', 'normal', 27, 'speed +30% to +48%']]
    )
  })

  it('ranks upgrades by their best target and skips items with nowhere to go', () => {
    assert.deepEqual(
      report.stock.upgrades.map((upgrade) => upgrade.name),
      ['speed-module-2', 'foundry']
    )
  })

  it('never targets groups that are not busy, and skips items with only those', () => {
    const only = buildQualityReport(
      raw({
        groups: [starved],
        flows,
        held: [{ surface: 'vulcanus', name: 'foundry', quality: 'uncommon', count: 5 }],
        crafting_speeds: { foundry: FOUNDRY_SPEEDS },
      })
    )
    assert.equal(only.stock.rows.length, 1)
    assert.deepEqual(only.stock.upgrades, [])
  })

  it('points a target at the lower-quality machines and names the group tier', () => {
    const mixed = group({
      surface: 'vulcanus',
      recipe: 'casting-iron',
      tier: 'rare',
      count: 5,
      statuses: { working: 5 },
      outputs: [rate('iron-plate', 1000)],
      products: [amount('iron-plate', 1)],
      machines: [
        { name: 'foundry', quality: 'normal', count: 3, positions: ['[gps=2,2,vulcanus]'] },
        { name: 'foundry', quality: 'uncommon', count: 2, positions: ['[gps=1,1,vulcanus]'] },
      ],
      positions: ['[gps=1,1,vulcanus]'],
    })
    const result = buildQualityReport(
      raw({
        groups: [mixed],
        flows: [flow('iron-plate', 'normal', 950, { surface: 'vulcanus' })],
        held: [{ surface: 'vulcanus', name: 'foundry', quality: 'uncommon', count: 9 }],
        crafting_speeds: { foundry: FOUNDRY_SPEEDS },
      })
    )
    const target = result.stock.upgrades[0]!.targets[0]!
    assert.equal(target.tier, 'rare')
    assert.deepEqual(target.positions, ['[gps=2,2,vulcanus]'])
  })

  it('takes utilization from the recipe main product, not the first output by name', () => {
    const smelter = group({
      surface: 'vulcanus',
      recipe: 'casting-iron',
      count: 10,
      statuses: { working: 10 },
      outputs: [rate('a-byproduct', 10), rate('iron-plate', 1000)],
      products: [amount('iron-plate', 1), amount('a-byproduct', 1)],
      machines: [{ name: 'foundry', quality: 'normal', count: 10 }],
    })
    const result = buildQualityReport(
      raw({
        groups: [smelter],
        flows: [
          flow('iron-plate', 'normal', 950, { surface: 'vulcanus' }),
          flow('a-byproduct', 'normal', 1, { surface: 'vulcanus' }),
        ],
        held: [{ surface: 'vulcanus', name: 'foundry', quality: 'uncommon', count: 9 }],
        crafting_speeds: { foundry: FOUNDRY_SPEEDS },
      })
    )
    assert.equal(result.stock.upgrades[0]!.targets[0]!.utilization, 0.95)
  })

  it('shares held stock across busy targets in rank order', () => {
    const second = group({
      surface: 'vulcanus',
      recipe: 'casting-steel',
      count: 8,
      statuses: { working: 8 },
      outputs: [rate('steel-plate', 100)],
      machines: [{ name: 'foundry', quality: 'normal', count: 8 }],
    })
    const shared = buildQualityReport(
      raw({
        groups: [busy, second],
        flows: [...flows, flow('steel-plate', 'normal', 90, { surface: 'vulcanus' })],
        held: [{ surface: 'vulcanus', name: 'foundry', quality: 'uncommon', count: 12 }],
        crafting_speeds: { foundry: FOUNDRY_SPEEDS },
      })
    )
    assert.deepEqual(
      shared.stock.upgrades[0]!.targets.map((target) => [target.recipe, target.replace]),
      [
        ['casting-iron', 10],
        ['casting-steel', 2],
      ]
    )
  })

  it('gives no upgrade to a row that is only placed', () => {
    const placedOnly = buildQualityReport(
      raw({
        groups: [busy],
        flows,
        placed: [{ surface: 'vulcanus', name: 'foundry', quality: 'uncommon', count: 3 }],
        crafting_speeds: { foundry: FOUNDRY_SPEEDS },
      })
    )
    assert.equal(placedOnly.stock.rows.length, 1)
    assert.deepEqual(placedOnly.stock.upgrades, [])
  })

  it('passes wasted quality modules through', () => {
    const wasted = buildQualityReport(
      raw({
        wasted: [
          {
            surface: 'nauvis',
            machine: 'crusher',
            recipe: 'metallic-asteroid-reprocessing',
            count: 2,
            positions: {},
          },
        ],
      })
    )
    assert.deepEqual(wasted.stock.wasted, [
      {
        surface: 'nauvis',
        machine: 'crusher',
        recipe: 'metallic-asteroid-reprocessing',
        count: 2,
        positions: [],
      },
    ])
  })
})
