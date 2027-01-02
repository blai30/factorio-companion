import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildLifetimeReport, trimLifetimeReport, type RawLifetimeReport } from '../src/lifetime.ts'

function raw(overrides: Partial<RawLifetimeReport> = {}): RawLifetimeReport {
  return {
    tick: 216_000,
    flows: {},
    killed: {},
    lost: {},
    built: {},
    mined: {},
    turrets: {},
    trains: { count: 0, kills: 0 },
    rockets_launched: 0,
    cargo: {},
    notable: {},
    pollution: {},
    ...overrides,
  }
}

describe('buildLifetimeReport', () => {
  it('handles a new save with empty Lua tables', () => {
    const report = buildLifetimeReport(raw())
    assert.deepEqual(report.flows, [])
    assert.deepEqual(report.weapons, { rows: [], unattributed: 0, top_turrets: [] })
    assert.equal(report.totals.items_produced, 0)
  })

  it('counts items but not fluids as items produced', () => {
    const report = buildLifetimeReport(
      raw({
        flows: [
          { name: 'iron-plate', kind: 'item', produced: 10, used: 4 },
          { name: 'water', kind: 'fluid', produced: 500, used: 500 },
        ],
      })
    )
    assert.equal(report.totals.items_produced, 10)
    assert.deepEqual(
      report.flows.map((row) => row.name),
      ['water', 'iron-plate']
    )
  })

  it('splits kills into enemies, asteroids, nature, and other', () => {
    const report = buildLifetimeReport(
      raw({
        killed: [
          { name: 'small-biter', type: 'unit', count: 5 },
          { name: 'small-worm-turret', type: 'turret', count: 7 },
          { name: 'small-metallic-asteroid', type: 'asteroid', count: 3 },
          { name: 'tree-01', type: 'tree', count: 2 },
          { name: 'gun-turret', type: 'ammo-turret', count: 1 },
          { name: 'removed-mod-entity', count: 1 },
        ],
      })
    )
    assert.deepEqual(report.kills.enemies, [
      { name: 'small-worm-turret', count: 7 },
      { name: 'small-biter', count: 5 },
    ])
    assert.equal(report.totals.enemies_killed, 12)
    assert.equal(report.totals.asteroids_destroyed, 3)
    assert.deepEqual(report.kills.nature, [{ name: 'tree-01', count: 2 }])
    assert.equal(report.kills.other.length, 2)
  })

  it('sums kills per weapon and leaves the rest unattributed', () => {
    const turret = (name: string, kills: number) => ({
      name,
      kills,
      damage: kills * 10,
      gps: `[gps=${kills},0,nauvis]`,
    })
    const report = buildLifetimeReport(
      raw({
        killed: [{ name: 'small-biter', type: 'unit', count: 20 }],
        turrets: [turret('gun-turret', 4), turret('gun-turret', 6), turret('laser-turret', 0)],
        trains: { count: 2, kills: 3 },
      })
    )
    assert.deepEqual(report.weapons.rows, [
      { name: 'gun-turret', placed: 2, kills: 10, damage: 100 },
      { name: 'locomotive', placed: 2, kills: 3, damage: null },
      { name: 'laser-turret', placed: 1, kills: 0, damage: 0 },
    ])
    assert.equal(report.weapons.unattributed, 7)
    assert.deepEqual(
      report.weapons.top_turrets.map((row) => row.kills),
      [6, 4]
    )
  })

  it('never reports negative unattributed kills', () => {
    const report = buildLifetimeReport(raw({ trains: { count: 1, kills: 3 } }))
    assert.equal(report.weapons.unattributed, 0)
  })

  it('merges built and mined counts', () => {
    const report = buildLifetimeReport(
      raw({
        built: [{ name: 'pipe', count: 8 }],
        mined: [
          { name: 'pipe', count: 3 },
          { name: 'tree-01', count: 9 },
        ],
      })
    )
    assert.deepEqual(report.building, [
      { name: 'pipe', built: 8, mined: 3 },
      { name: 'tree-01', built: 0, mined: 9 },
    ])
  })

  it('keeps notable items that were never made', () => {
    const report = buildLifetimeReport(
      raw({
        flows: [{ name: 'raw-fish', kind: 'item', produced: 0, used: 22 }],
        notable: ['atomic-bomb', 'raw-fish'],
      })
    )
    assert.deepEqual(report.notable, [
      { name: 'atomic-bomb', kind: 'item', produced: 0, used: 0 },
      { name: 'raw-fish', kind: 'item', produced: 0, used: 22 },
    ])
  })
})

describe('trimLifetimeReport', () => {
  const report = buildLifetimeReport(
    raw({
      flows: ['a', 'b', 'c'].map((name, i) => ({ name, kind: 'item', produced: 3 - i, used: 0 })),
      lost: [
        { name: 'pipe', count: 2 },
        { name: 'inserter', count: 1 },
      ],
    })
  )

  it('cuts lists but keeps totals', () => {
    const trimmed = trimLifetimeReport(report, 1)
    assert.equal(trimmed.flows.length, 1)
    assert.equal(trimmed.lost.length, 1)
    assert.equal(trimmed.totals.lost, 3)
  })

  it('returns named items even past the limit', () => {
    const trimmed = trimLifetimeReport(report, 1, ['b', 'c'])
    assert.deepEqual(
      trimmed.flows.map((row) => row.name),
      ['b', 'c']
    )
  })
})
