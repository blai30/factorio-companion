import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  ammoVerdict,
  assessTurrets,
  buildAdvice,
  buildAmmoChecks,
  buildArtillery,
  buildDefenseReport,
  buildHotSpots,
  buildLandMines,
  buildLosses,
  buildMap,
  buildPollution,
  buildWarnings,
  enemyCounts,
  groupEmissions,
  hasEnemies,
  hitDamage,
  killTime,
  mainAmmo,
  NOTE,
  resistedShare,
  resistedWarnings,
  spidertronRows,
  spidertronWarnings,
  summarizeTurrets,
  weakAmmoWarnings,
  type AmmoContext,
  type AmmoHolder,
  type RawAmmo,
  type RawDefenseReport,
  type RawDefenseSurface,
  type RawEmitterGroup,
  type RawMachine,
  type RawSpidertron,
  type RawTurret,
  type RawUnit,
} from '../src/defense.ts'

/** A save older than every window. */
const OLD_SAVE_MINUTES = 3000

/** Totals per window. The defaults keep the same per-minute rate in every window. */
const windowed = (one_hour: number, ten_hours = one_hour * 10, fifty_hours = ten_hours * 5) => ({
  one_hour,
  ten_hours,
  fifty_hours,
})

function surface(overrides: Partial<RawDefenseSurface> = {}): RawDefenseSurface {
  return {
    name: 'nauvis',
    pollutant: 'pollution',
    evolution: 0.9,
    enemies: { 'unit-spawner': 10, turret: 5, unit: 100, 'spider-unit': 0, 'segmented-unit': 0 },
    spawners: [],
    emitted: [],
    absorbed: [],
    chunks: [],
    turrets: [],
    ammo: [],
    losses: [],
    kills: windowed(0),
    evidence: [],
    groups: [],
    placeable: [
      'assembling-machine-2',
      'assembling-machine-3',
      'steel-furnace',
      'electric-furnace',
    ],
    units: [],
    spidertrons: [],
    ammo_damage: {},
    turret_attack: {},
    turret_damage: {},
    equipment_damage: {},
    mines: 0,
    ...overrides,
  }
}

function group(overrides: Partial<RawEmitterGroup> = {}): RawEmitterGroup {
  return {
    entity: 'assembling-machine-2',
    quality: 'normal',
    recipe: 'iron-gear-wheel',
    categories: ['crafting'],
    modules: [],
    count: 10,
    full_rate: 30,
    consumption_sum: 0,
    pollution_sum: 0,
    free_slots: 0,
    consumption_allowed: true,
    crafting_speed: 0.75,
    positions: ['[gps=1,2,nauvis]'],
    ...overrides,
  }
}

const MACHINES: RawMachine[] = [
  {
    name: 'assembling-machine-2',
    categories: ['advanced-crafting', 'crafting'],
    crafting_speed: 0.75,
    rates: { pollution: 3 },
    researched: true,
    productivity: 0,
    burner: false,
    tile_width: 3,
    tile_height: 3,
  },
  {
    name: 'assembling-machine-3',
    categories: ['advanced-crafting', 'crafting'],
    crafting_speed: 1.25,
    rates: { pollution: 2 },
    researched: true,
    productivity: 0,
    burner: false,
    tile_width: 3,
    tile_height: 3,
  },
  {
    name: 'steel-furnace',
    categories: ['smelting'],
    crafting_speed: 2,
    rates: { pollution: 4 },
    researched: true,
    productivity: 0,
    burner: true,
    tile_width: 2,
    tile_height: 2,
  },
  {
    name: 'electric-furnace',
    categories: ['smelting'],
    crafting_speed: 2,
    rates: { pollution: 1 },
    researched: true,
    productivity: 0,
    burner: false,
    tile_width: 3,
    tile_height: 3,
  },
]

describe('enemyCounts', () => {
  it('maps prototype types to enemy kinds', () => {
    assert.deepEqual(
      enemyCounts({
        'unit-spawner': 3,
        turret: 4,
        unit: 5,
        'spider-unit': 6,
        'segmented-unit': 7,
      }),
      { spawners: 3, worms: 4, units: 11, demolishers: 7 }
    )
    assert.deepEqual(enemyCounts({}), { spawners: 0, worms: 0, units: 0, demolishers: 0 })
  })

  it('detects whether any enemy exists', () => {
    assert.equal(hasEnemies(enemyCounts({})), false)
    assert.equal(hasEnemies(enemyCounts({ 'segmented-unit': 1 })), true)
  })
})

describe('groupEmissions', () => {
  it("splits each entity's measured emissions by modeled full rate", () => {
    const groups = [
      group({ full_rate: 30 }),
      group({ full_rate: 90, modules: [{ name: 'speed-module', count: 2 }] }),
      group({ entity: 'assembling-machine-3', full_rate: 20 }),
    ]
    const emitted = [
      { name: 'assembling-machine-2', ...windowed(4800) },
      { name: 'assembling-machine-3', ...windowed(600) },
    ]
    assert.deepEqual(groupEmissions(groups, emitted), [20, 60, 10])
  })

  it('gives 0 when the entity has no measured emissions', () => {
    assert.deepEqual(groupEmissions([group()], []), [0])
  })
})

describe('buildPollution', () => {
  it('sums flows per minute, ranks emitters, and splits absorbers', () => {
    const pollution = buildPollution(
      surface({
        emitted: [
          { name: 'assembling-machine-2', ...windowed(4800) },
          { name: 'electric-mining-drill', ...windowed(1200) },
        ],
        absorbed: [
          { name: 'tile-proxy', type: '', ...windowed(3000) },
          { name: 'tree-proxy', type: '', ...windowed(2400) },
          { name: 'biter-spawner', type: 'unit-spawner', ...windowed(600) },
        ],
        spawners: [
          { x: 0, y: 0, in_cloud: true },
          { x: 1, y: 1, in_cloud: false },
        ],
        chunks: [
          { x: 0, y: 0, value: 10 },
          { x: 1, y: 0, value: 40.5 },
        ],
      }),
      OLD_SAVE_MINUTES
    )
    assert.deepEqual(pollution, {
      pollutant: 'pollution',
      emitted: { one_hour: 100, ten_hours: 100, fifty_hours: 100 },
      absorbed: { one_hour: 100, ten_hours: 100, fifty_hours: 100 },
      growing: false,
      top_emitters: [
        { name: 'assembling-machine-2', per_min: 80, share: 0.8 },
        { name: 'electric-mining-drill', per_min: 20, share: 0.2 },
      ],
      absorbers: { tiles: 50, trees: 40, spawners: 10, other: 0 },
      spawners: 2,
      spawners_in_cloud: 1,
      chunks: 2,
      max_chunk: 40.5,
    })
  })

  it('flags a growing cloud when emitted is more than 5% above absorbed over 10 hours', () => {
    const growing = (emittedTenHours: number) =>
      buildPollution(
        surface({
          emitted: [{ name: 'boiler', ...windowed(6000, emittedTenHours) }],
          absorbed: [{ name: 'tile-proxy', type: '', ...windowed(6000, 60000) }],
        }),
        OLD_SAVE_MINUTES
      )?.growing
    assert.equal(growing(66000), true)
    assert.equal(growing(62000), false)
  })

  it('averages over the save age when it is younger than a window', () => {
    // 30 h old: 1800 minutes, so the 50 h window only has 1800 minutes of history.
    const pollution = buildPollution(
      surface({
        emitted: [{ name: 'boiler', ...windowed(6000, 60000, 180000) }],
        absorbed: [{ name: 'tile-proxy', type: '', ...windowed(3000, 30000, 90000) }],
      }),
      1800
    )
    assert.deepEqual(pollution?.emitted, { one_hour: 100, ten_hours: 100, fifty_hours: 100 })
    assert.deepEqual(pollution?.absorbed, { one_hour: 50, ten_hours: 50, fifty_hours: 50 })
  })

  it('uses the elapsed minutes for every window the save is younger than', () => {
    // 5 h old: 300 minutes, so the 10 h and 50 h windows both divide by 300.
    const pollution = buildPollution(
      surface({ emitted: [{ name: 'boiler', ...windowed(6000, 30000, 30000) }] }),
      300
    )
    assert.deepEqual(pollution?.emitted, { one_hour: 100, ten_hours: 100, fifty_hours: 100 })
  })

  it('never divides by less than one minute', () => {
    const pollution = buildPollution(
      surface({ emitted: [{ name: 'boiler', ...windowed(30) }] }),
      0.5
    )
    assert.equal(pollution?.emitted.one_hour, 30)
  })

  it('returns null without a pollutant', () => {
    assert.equal(buildPollution(surface({ pollutant: undefined }), OLD_SAVE_MINUTES), null)
  })
})

describe('buildAdvice', () => {
  const am2 = (overrides: Partial<RawEmitterGroup> = {}) =>
    surface({
      emitted: [{ name: 'assembling-machine-2', ...windowed(4800) }],
      groups: [group(overrides)],
    })
  const efficiency = { name: 'efficiency-module', consumption: -0.3 }

  it('fills free module slots with the best efficiency module', () => {
    const { advice } = buildAdvice(am2({ free_slots: 20 }), MACHINES, efficiency)
    const fill = advice.find((row) => row.kind === 'efficiency')
    assert.deepEqual(fill, {
      kind: 'efficiency',
      entity: 'assembling-machine-2',
      quality: 'normal',
      recipe: 'iron-gear-wheel',
      machines: 10,
      emissions_per_min: 80,
      saving_per_min: 48,
      message:
        'Put efficiency-module in the 20 free module slots of 10 assembling-machine-2 on iron-gear-wheel',
      positions: ['[gps=1,2,nauvis]'],
    })
  })

  it('floors consumption at 20%', () => {
    const { advice } = buildAdvice(am2({ free_slots: 20 }), MACHINES, {
      name: 'efficiency-module-3',
      consumption: -0.5,
    })
    assert.equal(advice.find((row) => row.kind === 'efficiency')?.saving_per_min, 64)
  })

  it('skips efficiency without research or when the recipe blocks consumption effects', () => {
    const none = buildAdvice(am2({ free_slots: 20 }), MACHINES, undefined).advice
    assert.equal(
      none.some((row) => row.kind === 'efficiency'),
      false
    )
    const blocked = buildAdvice(
      am2({ free_slots: 20, consumption_allowed: false }),
      MACHINES,
      efficiency
    ).advice
    assert.equal(
      blocked.some((row) => row.kind === 'efficiency'),
      false
    )
  })

  it('reports emissions added by modules', () => {
    const { module_pollution } = buildAdvice(
      am2({
        consumption_sum: 7,
        pollution_sum: 1,
        modules: [{ name: 'speed-module-2', count: 2 }],
      }),
      MACHINES,
      efficiency
    )
    assert.deepEqual(module_pollution, [
      {
        entity: 'assembling-machine-2',
        quality: 'normal',
        recipe: 'iron-gear-wheel',
        machines: 10,
        modules_text: '2x speed-module-2',
        emissions_per_min: 80,
        added_per_min: 37.2,
        positions: ['[gps=1,2,nauvis]'],
      },
    ])
  })

  it('says beacons only for pollution effects without modules', () => {
    const { module_pollution } = buildAdvice(am2({ pollution_sum: 5 }), MACHINES, efficiency)
    assert.equal(module_pollution[0]?.modules_text, 'beacons only')
  })

  it('uses the singular for one free module slot', () => {
    const { advice } = buildAdvice(am2({ count: 1, free_slots: 1 }), MACHINES, efficiency)
    assert.equal(
      advice.find((row) => row.kind === 'efficiency')?.message,
      'Put efficiency-module in the 1 free module slot of 1 assembling-machine-2 on iron-gear-wheel'
    )
  })

  it('suggests the machine with the lowest emissions per item made', () => {
    const { advice } = buildAdvice(am2(), MACHINES, efficiency)
    const tier = advice.find((row) => row.kind === 'machine_tier')
    assert.equal(tier?.saving_per_min, 48)
    assert.equal(
      tier?.message,
      'Replace 10 assembling-machine-2 on iron-gear-wheel with assembling-machine-3'
    )
  })

  describe('machine tier per item made', () => {
    const emPlant: RawMachine = {
      name: 'electromagnetic-plant',
      categories: ['crafting'],
      crafting_speed: 2,
      rates: { pollution: 4 },
      researched: true,
      productivity: 0.5,
      burner: false,
      tile_width: 5,
      tile_height: 5,
    }
    const foundry: RawMachine = {
      ...emPlant,
      name: 'foundry',
      crafting_speed: 4,
      rates: { pollution: 6 },
    }
    const biochamber: RawMachine = {
      ...emPlant,
      name: 'biochamber',
      rates: { pollution: -1 },
      burner: true,
      tile_width: 3,
      tile_height: 3,
    }
    const placeable = ['assembling-machine-3', 'electromagnetic-plant', 'foundry', 'biochamber']
    const tiers = (entity: string, craftingSpeed: number, available: RawMachine[]) =>
      buildAdvice(
        surface({
          emitted: [{ name: entity, ...windowed(4800) }],
          groups: [group({ entity, crafting_speed: craftingSpeed })],
          placeable,
        }),
        available,
        undefined
      ).advice.filter((row) => row.kind === 'machine_tier')

    it('does not replace a machine with built-in productivity by a worse one per item', () => {
      assert.deepEqual(tiers('electromagnetic-plant', 2, [...MACHINES, emPlant]), [])
    })

    it('counts built-in productivity of the candidate', () => {
      const [tier] = tiers('assembling-machine-3', 1.25, [...MACHINES, foundry])
      assert.equal(
        tier?.message,
        'Replace 10 assembling-machine-3 on iron-gear-wheel with foundry (5x5 instead of 3x3)'
      )
      assert.equal(tier?.saving_per_min, 30)
    })

    it('never suggests a fuel-burning machine for an electric one', () => {
      assert.deepEqual(tiers('assembling-machine-3', 1.25, [...MACHINES, biochamber]), [])
    })
  })

  it('notes a different footprint', () => {
    const furnaces = surface({
      emitted: [{ name: 'steel-furnace', ...windowed(2400) }],
      groups: [
        group({
          entity: 'steel-furnace',
          recipe: 'iron-plate',
          categories: ['smelting'],
          crafting_speed: 2,
          full_rate: 40,
        }),
      ],
    })
    const { advice } = buildAdvice(furnaces, MACHINES, efficiency)
    assert.deepEqual(
      advice.map((row) => [row.kind, row.saving_per_min, row.message]),
      [
        [
          'machine_tier',
          30,
          'Replace 10 steel-furnace on iron-plate with electric-furnace (3x3 instead of 2x2)',
        ],
      ]
    )
  })

  it('skips machines that are not researched or not allowed on the surface', () => {
    const unresearched = MACHINES.map((machine) =>
      machine.name === 'assembling-machine-3' ? { ...machine, researched: false } : machine
    )
    assert.equal(buildAdvice(am2(), unresearched, efficiency).advice.length, 0)
    const elsewhere = surface({
      emitted: [{ name: 'assembling-machine-2', ...windowed(4800) }],
      groups: [group()],
      placeable: ['assembling-machine-2'],
    })
    assert.equal(buildAdvice(elsewhere, MACHINES, efficiency).advice.length, 0)
  })

  it('ranks advice by saving', () => {
    const mixed = surface({
      emitted: [
        { name: 'assembling-machine-2', ...windowed(4800) },
        { name: 'steel-furnace', ...windowed(2400) },
      ],
      groups: [
        group({ free_slots: 20 }),
        group({
          entity: 'steel-furnace',
          recipe: 'iron-plate',
          categories: ['smelting'],
          crafting_speed: 2,
          full_rate: 40,
        }),
      ],
    })
    const savings = buildAdvice(mixed, MACHINES, {
      name: 'efficiency-module-3',
      consumption: -0.5,
    }).advice.map((row) => row.saving_per_min)
    assert.deepEqual(savings, [64, 48, 30])
  })

  it('gives nothing without a pollutant', () => {
    const result = buildAdvice(surface({ pollutant: undefined }), MACHINES, efficiency)
    assert.deepEqual(result, { advice: [], module_pollution: [] })
  })
})

const UNITS: RawUnit[] = [
  {
    name: 'big-biter',
    count: 10,
    health: 375,
    resistances: [
      { type: 'explosion', decrease: 0, percent: 0.1 },
      { type: 'physical', decrease: 8, percent: 0.1 },
    ],
  },
  { name: 'small-biter', count: 10, health: 15, resistances: [] },
]

const AMMO: RawAmmo[] = [
  {
    name: 'firearm-magazine',
    category: 'bullet',
    enabled: true,
    cooldown: 1,
    damages: [{ amount: 5, type: 'physical' }],
  },
  {
    name: 'piercing-rounds-magazine',
    category: 'bullet',
    enabled: true,
    cooldown: 1,
    damages: [{ amount: 8, type: 'physical' }],
  },
  {
    name: 'uranium-rounds-magazine',
    category: 'bullet',
    enabled: false,
    cooldown: 1,
    damages: [{ amount: 24, type: 'physical' }],
  },
  {
    name: 'rocket',
    category: 'rocket',
    enabled: true,
    cooldown: 1,
    damages: [{ amount: 200, type: 'explosion' }],
  },
  {
    name: 'explosive-rocket',
    category: 'rocket',
    enabled: true,
    cooldown: 1,
    damages: [
      { amount: 50, type: 'explosion' },
      { amount: 100, type: 'explosion', radius: 6.5 },
    ],
  },
  {
    name: 'atomic-bomb',
    category: 'rocket',
    enabled: true,
    cooldown: 10,
    damages: [
      { amount: 400, type: 'explosion' },
      { amount: 100, type: 'explosion', radius: 3 },
      { amount: 400, type: 'explosion', radius: 3 },
    ],
  },
  { name: 'capture-robot-rocket', category: 'rocket', enabled: true, cooldown: 1, damages: [] },
]

const RESEARCHED: AmmoContext = {
  ammo: AMMO,
  units: UNITS,
  ammo_damage: { bullet: 2, rocket: 2.8 },
}

function holder(overrides: Partial<AmmoHolder> = {}): AmmoHolder {
  return {
    name: 'gun-turret',
    categories: ['bullet'],
    loaded: 'firearm-magazine',
    turret_attack: 2,
    x: 0,
    y: 0,
    ...overrides,
  }
}

const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-3, `${actual} is not ${expected}`)

describe('hitDamage', () => {
  it('subtracts the flat decrease, then the percent', () => {
    near(hitDamage(45, { type: 'physical', decrease: 8, percent: 0.1 }), 33.3)
  })

  it('turns damage below 1 after the flat decrease into 1 / (2 + decrease - damage)', () => {
    near(hitDamage(5, { type: 'physical', decrease: 8, percent: 0.1 }), 0.18)
    near(hitDamage(8.5, { type: 'physical', decrease: 8, percent: 0 }), 1 / 1.5)
    near(hitDamage(9, { type: 'physical', decrease: 8, percent: 0 }), 1)
  })

  it('takes full damage without a resistance', () => {
    assert.equal(hitDamage(45), 45)
  })
})

describe('killTime', () => {
  it('sums count x health / hit over the enemies, times the cooldown', () => {
    near(killTime([{ amount: 5, type: 'physical' }], 9, 1, UNITS), 3750 / 33.3 + 150 / 45)
    near(killTime([{ amount: 5, type: 'physical' }], 9, 2, UNITS), 2 * (3750 / 33.3 + 150 / 45))
  })

  it('applies each damage effect against its own resistance', () => {
    const explosive = [
      { amount: 50, type: 'explosion' },
      { amount: 100, type: 'explosion', radius: 6.5 },
    ]
    near(killTime(explosive, 3.8, 1, UNITS), 3750 / 513 + 150 / 570)
  })

  it('is infinite without damage or when an enemy is immune', () => {
    const immune: RawUnit = {
      name: 'immune',
      count: 1,
      health: 100,
      resistances: [{ type: 'physical', decrease: 0, percent: 1 }],
    }
    assert.equal(killTime([{ amount: 5, type: 'physical' }], 1, 1, [...UNITS, immune]), Infinity)
    assert.equal(killTime([], 1, 1, UNITS), Infinity)
  })
})

describe('mainAmmo', () => {
  it('picks the stack with the most items', () => {
    assert.equal(
      mainAmmo([
        { name: 'firearm-magazine', quality: 'normal', count: 5 },
        { name: 'piercing-rounds-magazine', quality: 'normal', count: 9 },
      ]),
      'piercing-rounds-magazine'
    )
    assert.equal(mainAmmo([]), undefined)
  })
})

describe('ammoVerdict', () => {
  it('finds researched ammo that kills the enemies faster, with research bonuses', () => {
    assert.deepEqual(ammoVerdict(holder(), RESEARCHED), {
      best: 'piercing-rounds-magazine',
      gain: 1.73,
      area: [],
    })
  })

  it('weighs research levels: flat resistances matter more without research', () => {
    const verdict = ammoVerdict(holder({ turret_attack: 0 }), { ...RESEARCHED, ammo_damage: {} })
    assert.equal(verdict?.gain, 2.5)
  })

  it('skips ammo without a researched recipe', () => {
    assert.equal(
      ammoVerdict(holder({ loaded: 'piercing-rounds-magazine' }), RESEARCHED)?.best,
      null
    )
  })

  it('lists area ammo but never suggests it as an upgrade over faster single-target ammo', () => {
    const spiderHolder = holder({
      name: 'spidertron',
      categories: ['rocket'],
      loaded: 'rocket',
      turret_attack: 0,
    })
    assert.deepEqual(ammoVerdict(spiderHolder, RESEARCHED), {
      best: null,
      gain: 1,
      area: ['explosive-rocket (radius 6.5)'],
    })
  })

  it('never downgrades loaded area ammo and lists no area ammo far slower than the fastest option', () => {
    const loadedExplosive = holder({
      name: 'spidertron',
      categories: ['rocket'],
      loaded: 'explosive-rocket',
      turret_attack: 0,
    })
    assert.deepEqual(ammoVerdict(loadedExplosive, RESEARCHED), {
      best: null,
      gain: 1,
      area: [],
    })
  })

  it('pins the 1.25x gain at the boundary', () => {
    // One 100 health enemy without resistances: kill time is 100 / damage, so gain = candidate / loaded damage.
    const plain: RawUnit[] = [{ name: 'biter', count: 1, health: 100, resistances: [] }]
    const withCandidate = (amount: number): AmmoContext => ({
      ammo: [AMMO[0]!, { ...AMMO[1]!, damages: [{ amount, type: 'physical' }] }],
      units: plain,
      ammo_damage: {},
    })
    const turretHolder = holder({ turret_attack: 0 })
    // 6.2 / 5 = 1.24, just under.
    assert.equal(ammoVerdict(turretHolder, withCandidate(6.2))?.best, null)
    // 6.3 / 5 = 1.26, just over.
    const over = ammoVerdict(turretHolder, withCandidate(6.3))
    assert.equal(over?.best, 'piercing-rounds-magazine')
    assert.equal(over?.gain, 1.26)
  })

  it('drops enemies immune to the loaded ammo and times every ammo against the rest', () => {
    const immune: RawUnit = {
      name: 'immune-worm',
      count: 1,
      health: 1000,
      resistances: [{ type: 'physical', decrease: 0, percent: 1 }],
    }
    const verdict = ammoVerdict(holder(), { ...RESEARCHED, units: [...UNITS, immune] })
    assert.equal(verdict?.best, 'piercing-rounds-magazine')
    assert.equal(verdict?.gain, 1.73)
    assert.equal(ammoVerdict(holder(), { ...RESEARCHED, units: [immune] }), null)
  })

  it('skips candidates that cannot hurt an enemy the loaded ammo hurts', () => {
    const armored: RawUnit = {
      name: 'armored',
      count: 1,
      health: 10000,
      resistances: [{ type: 'physical', decrease: 0, percent: 1 }],
    }
    const small: RawUnit = { name: 'small', count: 1, health: 100, resistances: [] }
    const blast: RawAmmo = {
      name: 'blast',
      category: 'bullet',
      enabled: true,
      cooldown: 1,
      damages: [{ amount: 10, type: 'explosion' }],
    }
    const slug: RawAmmo = {
      name: 'slug',
      category: 'bullet',
      enabled: true,
      cooldown: 1,
      damages: [{ amount: 10, type: 'physical' }],
    }
    const verdict = ammoVerdict(holder({ loaded: 'blast', turret_attack: 0 }), {
      ammo: [blast, slug],
      units: [armored, small],
      ammo_damage: {},
    })
    assert.equal(verdict?.best, null)
  })

  it('gives no verdict without enemy units or for ammo without damage', () => {
    assert.equal(ammoVerdict(holder(), { ...RESEARCHED, units: [] }), null)
    const capture = holder({
      name: 'spidertron',
      categories: ['rocket'],
      loaded: 'capture-robot-rocket',
    })
    assert.equal(ammoVerdict(capture, RESEARCHED), null)
  })
})

describe('buildAmmoChecks', () => {
  it('groups holders by name and loaded ammo', () => {
    const checks = buildAmmoChecks(
      [
        holder({ x: 1, y: 1 }),
        holder({ x: 2, y: 2 }),
        holder({ loaded: 'piercing-rounds-magazine', x: 3, y: 3 }),
      ],
      RESEARCHED,
      'nauvis'
    )
    assert.deepEqual(checks, [
      {
        holder: 'gun-turret',
        count: 2,
        loaded: 'firearm-magazine',
        best: 'piercing-rounds-magazine',
        gain: 1.73,
        area: [],
        positions: ['[gps=1,1,nauvis]', '[gps=2,2,nauvis]'],
      },
      {
        holder: 'gun-turret',
        count: 1,
        loaded: 'piercing-rounds-magazine',
        best: null,
        gain: 1,
        area: [],
        positions: ['[gps=3,3,nauvis]'],
      },
    ])
  })
})

describe('weakAmmoWarnings', () => {
  it('warns once per check with a better ammo', () => {
    const checks = buildAmmoChecks([holder(), holder()], RESEARCHED, 'nauvis')
    assert.deepEqual(
      weakAmmoWarnings(checks).map((warning) => [warning.kind, warning.count, warning.message]),
      [
        [
          'weak_ammo',
          2,
          '2 gun-turret hold firearm-magazine: piercing-rounds-magazine kills the enemies here 1.73x faster',
        ],
      ]
    )
  })
})

describe('resisted damage', () => {
  const pentapods: RawUnit[] = [
    {
      name: 'small-wriggler-pentapod',
      count: 72,
      health: 100,
      resistances: [{ type: 'laser', decrease: 0, percent: 0.5 }],
    },
    {
      name: 'small-stomper-pentapod',
      count: 11,
      health: 3500,
      resistances: [
        { type: 'laser', decrease: 0, percent: 0.8 },
        { type: 'physical', decrease: 2, percent: 0.5 },
      ],
    },
    {
      name: 'small-strafer-pentapod',
      count: 32,
      health: 800,
      resistances: [
        { type: 'laser', decrease: 0, percent: 0.5 },
        { type: 'physical', decrease: 2, percent: 0.1 },
      ],
    },
    {
      name: 'medium-strafer-pentapod',
      count: 4,
      health: 1400,
      resistances: [
        { type: 'laser', decrease: 0, percent: 0.5 },
        { type: 'physical', decrease: 2, percent: 0.1 },
      ],
    },
  ]

  it('weights percent resistance by count x health', () => {
    near(resistedShare('laser', pentapods), 50000 / 76900)
    assert.equal(resistedShare('fire', pentapods), 0)
  })

  it('warns at 50% or more', () => {
    const warnings = resistedWarnings(
      [
        {
          name: 'laser-turret',
          count: 50,
          damages: [{ amount: 10, type: 'laser' }],
          positions: ['[gps=1,1,gleba]'],
        },
        {
          name: 'gun-turret-like',
          count: 1,
          damages: [{ amount: 5, type: 'physical' }],
          positions: [],
        },
      ],
      pentapods
    )
    assert.deepEqual(warnings, [
      {
        kind: 'resisted',
        count: 50,
        message: 'Enemies here resist laser-turret damage (laser) by 65% on average',
        positions: ['[gps=1,1,gleba]'],
      },
    ])
  })
})

function turret(overrides: Partial<RawTurret> = {}): RawTurret {
  return {
    name: 'gun-turret',
    type: 'ammo-turret',
    x: 0,
    y: 0,
    status: 'working',
    categories: ['bullet'],
    ammo: [{ name: 'firearm-magazine', quality: 'normal', count: 10 }],
    empty: false,
    ...overrides,
  }
}

const piercing = [{ name: 'piercing-rounds-magazine', quality: 'normal', count: 10 }]

const weakYellow = () => buildAmmoChecks([holder()], RESEARCHED, 'nauvis')

describe('assessTurrets', () => {
  it('sets a state per turret', () => {
    const turrets = [
      turret(),
      turret({ ammo: piercing }),
      turret({ ammo: [], empty: true, status: 'no_ammo' }),
      turret({
        name: 'laser-turret',
        type: 'electric-turret',
        status: 'no_power',
        categories: [],
        ammo: [],
      }),
      turret({
        name: 'flamethrower-turret',
        type: 'fluid-turret',
        status: 'no_input_fluid',
        categories: ['flamethrower'],
        ammo: [],
      }),
      turret({ status: 'disabled_by_control_behavior' }),
      turret({
        name: 'artillery-wagon',
        type: 'artillery-wagon',
        status: 'unknown',
        categories: ['artillery-shell'],
        ammo: [],
        empty: true,
        range: 224,
      }),
    ]
    assert.deepEqual(
      assessTurrets(turrets, weakYellow()).map((entry) => entry.state),
      ['weak_ammo', 'ok', 'empty', 'no_power', 'no_fluid', 'other', 'empty']
    )
  })
})

describe('buildWarnings', () => {
  it('counts each problem with up to 3 gps', () => {
    const turrets = [
      ...[0, 1, 2, 3].map((i) => turret({ x: i, y: 0, ammo: [], empty: true, status: 'no_ammo' })),
      turret({ x: 10, y: 10 }),
      turret({
        name: 'laser-turret',
        type: 'electric-turret',
        status: 'low_power',
        categories: [],
        ammo: [],
      }),
    ]
    const warnings = buildWarnings(assessTurrets(turrets, weakYellow()), 'nauvis')
    assert.deepEqual(warnings, [
      {
        kind: 'empty',
        count: 4,
        message: '4 turrets have no ammo',
        positions: ['[gps=0,0,nauvis]', '[gps=1,0,nauvis]', '[gps=2,0,nauvis]'],
      },
      {
        kind: 'no_power',
        count: 1,
        message: '1 turret has no or low power',
        positions: ['[gps=0,0,nauvis]'],
      },
    ])
  })
})

describe('summarizeTurrets', () => {
  it('counts states and sums ammo per turret name', () => {
    const summary = summarizeTurrets(
      assessTurrets(
        [turret(), turret({ ammo: piercing }), turret({ ammo: [], empty: true })],
        weakYellow()
      )
    )
    assert.deepEqual(summary, [
      {
        name: 'gun-turret',
        count: 3,
        states: { weak_ammo: 1, ok: 1, empty: 1 },
        ammo: [
          { name: 'firearm-magazine', quality: 'normal', count: 10 },
          { name: 'piercing-rounds-magazine', quality: 'normal', count: 10 },
        ],
      },
    ])
  })
})

function spidertron(overrides: Partial<RawSpidertron> = {}): RawSpidertron {
  return {
    name: 'spidertron',
    x: 0,
    y: 0,
    categories: ['rocket'],
    ammo: [{ name: 'rocket', quality: 'normal', count: 400 }],
    auto_target: true,
    equipment: [{ name: 'personal-laser-defense-equipment', count: 4 }],
    ...overrides,
  }
}

describe('spidertrons', () => {
  it('lists each spidertron and warns about missing ammo and manual targeting', () => {
    const rows = spidertronRows(
      [spidertron(), spidertron({ x: 5, y: 5, ammo: [], auto_target: false })],
      'nauvis'
    )
    assert.deepEqual(rows[1], {
      gps: '[gps=5,5,nauvis]',
      name: 'spidertron',
      ammo: [],
      auto_target: false,
      equipment: [{ name: 'personal-laser-defense-equipment', count: 4 }],
    })
    assert.deepEqual(
      spidertronWarnings(rows).map((warning) => [
        warning.kind,
        warning.count,
        warning.message,
        warning.positions,
      ]),
      [
        ['spider_no_ammo', 1, '1 spidertron has no ammo', ['[gps=5,5,nauvis]']],
        [
          'spider_manual',
          1,
          '1 spidertron only fires with a driver (auto-targeting is off)',
          ['[gps=5,5,nauvis]'],
        ],
      ]
    )
  })
})

describe('buildArtillery', () => {
  it('counts artillery and shells, and spawners in range with range research', () => {
    const artillery = [
      turret({
        name: 'artillery-turret',
        type: 'artillery-turret',
        categories: ['artillery-shell'],
        ammo: [{ name: 'artillery-shell', quality: 'normal', count: 5 }],
        range: 224,
      }),
      turret({
        name: 'artillery-wagon',
        type: 'artillery-wagon',
        x: 1000,
        categories: ['artillery-shell'],
        ammo: [],
        empty: true,
        range: 224,
      }),
      turret(),
    ]
    const spawners = [
      { x: 300, y: 0, in_cloud: false },
      { x: 1300, y: 0, in_cloud: false },
      { x: 0, y: 400, in_cloud: false },
    ]
    assert.deepEqual(buildArtillery(artillery, spawners, 0.5), {
      turrets: 1,
      wagons: 1,
      empty: 1,
      shells: [{ name: 'artillery-shell', quality: 'normal', count: 5 }],
      range: 336,
      spawners: 3,
      spawners_in_range: 2,
    })
  })

  it('is null without artillery', () => {
    assert.equal(buildArtillery([turret()], [], 0), null)
  })
})

describe('buildLandMines', () => {
  it('counts placed, lost, and mine ghosts', () => {
    const mines = buildLandMines(
      100,
      ['land-mine'],
      [
        { name: 'land-mine', buildable: true, ...windowed(0, 3338.5, 7218) },
        { name: 'gun-turret', buildable: true, ...windowed(1) },
      ],
      [
        { kind: 'ghost', name: 'land-mine', x: 0, y: 0 },
        { kind: 'ghost', name: 'land-mine', x: 1, y: 0 },
        { kind: 'ghost', name: 'roboport', x: 2, y: 0 },
        { kind: 'remnant', name: 'land-mine-remnants', x: 3, y: 0 },
      ]
    )
    assert.deepEqual(mines, {
      placed: 100,
      lost: { one_hour: 0, ten_hours: 3339, fifty_hours: 7218 },
      ghosts: 2,
    })
  })

  it('is null when none are placed or lost', () => {
    assert.equal(buildLandMines(0, ['land-mine'], [], []), null)
  })
})

describe('buildLosses', () => {
  it('keeps buildable losses, rounds counts, and sorts by the 10 hour count', () => {
    const losses = buildLosses([
      { name: 'tree-01', buildable: false, ...windowed(15, 50, 100) },
      { name: 'gun-turret', buildable: true, ...windowed(0, 4.6, 495) },
      { name: 'land-mine', buildable: true, ...windowed(0, 3338.5, 7218) },
      { name: 'stone-wall', buildable: true, ...windowed(0, 0, 0) },
    ])
    assert.deepEqual(losses, [
      { name: 'land-mine', one_hour: 0, ten_hours: 3339, fifty_hours: 7218 },
      { name: 'gun-turret', one_hour: 0, ten_hours: 5, fifty_hours: 495 },
    ])
  })
})

describe('buildHotSpots', () => {
  it('merges neighboring cells, counts ghosts only next to attacks, and sorts attacks first', () => {
    const spots = buildHotSpots(
      [
        { x: -100, y: 500, kind: 'remnant' },
        { x: -70, y: 498, kind: 'remnant' },
        { x: -130, y: 500, kind: 'damaged' },
        { x: -100, y: 502, kind: 'ghost' },
        { x: -350, y: 260, kind: 'empty_turret' },
        { x: -352, y: 262, kind: 'ghost' },
        { x: 1000, y: 1000, kind: 'ghost' },
      ],
      [{ x: -100, y: 900, in_cloud: false }],
      'nauvis'
    )
    assert.deepEqual(spots, [
      {
        gps: '[gps=-100,499.3,nauvis]',
        x: -100,
        y: 499.3,
        radius: 30,
        remnants: 2,
        damaged: 1,
        ghosts: 1,
        empty_turrets: 0,
        unpowered_turrets: 0,
        nearest_spawner: 401,
      },
      {
        gps: '[gps=-350,260,nauvis]',
        x: -350,
        y: 260,
        radius: 16,
        remnants: 0,
        damaged: 0,
        ghosts: 0,
        empty_turrets: 1,
        unpowered_turrets: 0,
        nearest_spawner: 687,
      },
    ])
  })

  it('has no nearest spawner without spawners', () => {
    const [spot] = buildHotSpots([{ x: 0, y: 0, kind: 'remnant' }], [], 'nauvis')
    assert.equal(spot?.nearest_spawner, null)
  })

  it('does not chain a row of cells into one hot spot', () => {
    const remnant = (x: number) => ({ x, y: 10, kind: 'remnant' as const })
    const spots = buildHotSpots(
      [remnant(10), remnant(20), remnant(30), remnant(70), remnant(130)],
      [],
      'nauvis'
    )
    assert.deepEqual(
      spots.map((spot) => spot.remnants),
      [4, 1]
    )
  })

  it('anchors on the densest cell even when a sparser cell comes first', () => {
    const remnant = (x: number) => ({ x, y: 10, kind: 'remnant' as const })
    const spots = buildHotSpots(
      [remnant(10), remnant(70), remnant(80), remnant(90), remnant(130), remnant(200)],
      [],
      'nauvis'
    )
    assert.deepEqual(
      spots.map((spot) => spot.remnants),
      [5, 1]
    )
  })
})

describe('buildMap', () => {
  it('fits the bounds of chunks, turrets, and evidence, padded by a chunk', () => {
    const map = buildMap(
      [{ x: 0, y: 0, value: 5 }],
      [{ x: 100, y: 0, name: 'gun-turret', state: 'ok' }],
      [],
      [
        { x: 1000, y: 1000, in_cloud: false },
        { x: 60, y: 10, in_cloud: true },
      ]
    )
    assert.deepEqual(map, {
      center: { x: 50, y: 16 },
      radius: 82,
      chunks: [{ x: 0, y: 0, value: 5 }],
      turrets: [{ x: 100, y: 0, name: 'gun-turret', state: 'ok' }],
      evidence: [],
      spawners: [{ x: 60, y: 10, in_cloud: true }],
    })
  })

  it('is null with nothing to draw', () => {
    assert.equal(buildMap([], [], [], []), null)
  })
})

describe('buildDefenseReport', () => {
  const report = (surfaces: RawDefenseSurface[]): RawDefenseReport => ({
    surfaces,
    names: surfaces.map((entry) => entry.name),
    unknown: false,
    pollution_enabled: true,
    expansion_enabled: true,
    machines: MACHINES,
    artillery_range_modifier: 0,
    mine_names: ['land-mine'],
    ticks: OLD_SAVE_MINUTES * 3600,
  })
  const none = { 'unit-spawner': 0, turret: 0, unit: 0, 'spider-unit': 0, 'segmented-unit': 0 }
  const armed = {
    ammo: AMMO,
    units: UNITS,
    ammo_damage: { bullet: 2, rocket: 2.8 },
    turret_attack: { 'gun-turret': 2 },
  }

  it('keeps surfaces with enemies or a pollutant', () => {
    const result = buildDefenseReport(
      report([
        surface({ ...armed, turrets: [turret({ ammo: [], empty: true }), turret({ x: 20 })] }),
        surface({
          name: 'vulcanus',
          pollutant: undefined,
          enemies: { ...none, 'segmented-unit': 12 },
        }),
        surface({ name: 'fulgora', pollutant: undefined, enemies: none }),
      ])
    )
    assert.deepEqual(
      result.surfaces.map((entry) => [entry.surface, entry.pollution === null, entry.enemies]),
      [
        ['nauvis', false, { spawners: 10, worms: 5, units: 100, demolishers: 0 }],
        ['vulcanus', true, { spawners: 0, worms: 0, units: 0, demolishers: 12 }],
      ]
    )
    const nauvis = result.surfaces[0]!
    assert.deepEqual(
      nauvis.warnings.map((warning) => warning.kind),
      ['empty', 'weak_ammo']
    )
    assert.equal(nauvis.ammo[0]?.best, 'piercing-rounds-magazine')
    assert.equal(nauvis.hot_spots[0]?.empty_turrets, 1)
    assert.deepEqual(
      nauvis.map?.turrets.map((entry) => entry.state),
      ['empty', 'weak_ammo']
    )
    assert.equal(result.note, NOTE)
  })

  it('checks spidertron ammo and warns about resisted turret and equipment damage', () => {
    const stomper = {
      name: 'small-stomper-pentapod',
      count: 1,
      health: 100,
      resistances: [{ type: 'laser', decrease: 0, percent: 0.8 }],
    }
    const result = buildDefenseReport(
      report([
        surface({
          ...armed,
          name: 'gleba',
          units: [stomper],
          turrets: [
            turret({ name: 'laser-turret', type: 'electric-turret', categories: [], ammo: [] }),
          ],
          turret_damage: { 'laser-turret': [{ amount: 10, type: 'laser' }] },
          spidertrons: [spidertron()],
          equipment_damage: { 'personal-laser-defense-equipment': [{ amount: 10, type: 'laser' }] },
          mines: 801,
        }),
      ])
    )
    const gleba = result.surfaces[0]!
    assert.deepEqual(
      gleba.warnings.map((warning) => warning.message),
      [
        'Enemies here resist laser-turret damage (laser) by 80% on average',
        'Enemies here resist personal-laser-defense-equipment damage (laser) by 80% on average',
      ]
    )
    assert.deepEqual(
      gleba.ammo.map((check) => [check.holder, check.loaded, check.best, check.area]),
      [['spidertron', 'rocket', null, ['explosive-rocket (radius 6.5)']]]
    )
    assert.equal(gleba.spidertrons.length, 1)
    assert.equal(gleba.land_mines?.placed, 801)
    assert.equal(gleba.artillery, null)
  })

  it('skips defenses on a surface without enemies', () => {
    const result = buildDefenseReport(
      report([
        surface({
          name: 'aquilo',
          enemies: none,
          turrets: [turret({ ammo: [], empty: true })],
          spidertrons: [spidertron()],
          losses: [{ name: 'gun-turret', buildable: true, ...windowed(1) }],
        }),
      ])
    )
    const aquilo = result.surfaces[0]!
    assert.deepEqual(
      [
        aquilo.turrets,
        aquilo.warnings,
        aquilo.losses,
        aquilo.hot_spots,
        aquilo.ammo,
        aquilo.spidertrons,
      ],
      [[], [], [], [], [], []]
    )
    assert.equal(aquilo.artillery, null)
    assert.equal(aquilo.land_mines, null)
  })
})
