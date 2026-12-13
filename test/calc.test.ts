import assert from 'node:assert/strict'
import fs from 'node:fs'
import { describe, it } from 'node:test'

import { Calculator, CalcError, fillSlots, type GameData } from '../src/calc.ts'

// Subset of real Factorio 2.1 / Space Age prototype data exported by lua/game_data.lua.
const DATA: GameData = JSON.parse(
  fs.readFileSync(new URL('./game_data_fixture.json', import.meta.url), 'utf8')
)
const calc = () => new Calculator(DATA)
const approx = (actual: number, expected: number, tol = 1e-3) =>
  assert.ok(Math.abs(actual - expected) <= tol, `expected ${expected}, got ${actual}`)
const byRecipe = (result: ReturnType<Calculator['solve']>) =>
  Object.fromEntries(result.recipes.map((r) => [r.recipe, r]))

describe('Calculator', () => {
  it('computes the classic 3:2 green circuit ratio', () => {
    const result = calc().solve(
      { 'electronic-circuit': 120 },
      {
        defaultSetup: { machine: 'assembling-machine-2' },
        rawItems: ['iron-plate', 'copper-plate'],
      }
    )
    const rows = byRecipe(result)
    approx(rows['electronic-circuit']!.machines_exact, 4 / 3)
    approx(rows['copper-cable']!.machines_exact, 2)
    assert.deepEqual(result.raw_inputs_per_min, { 'copper-plate': 180, 'iron-plate': 120 })
  })

  it('applies modules and beacons with diminishing returns', () => {
    const row = calc().makeRow(
      'iron-gear-wheel',
      'iron-gear-wheel',
      {},
      {
        'iron-gear-wheel': {
          machine: 'assembling-machine-3',
          modules: ['productivity-module-3'],
          beacons: 8,
          beacon_modules: ['speed-module-3'],
        },
      },
      {}
    )
    // 4x prod3: -0.6 speed, +0.4 prod. Beacons: 8 * 2 * 0.5 speed * 1.5 effectivity * profile[8]=0.3535.
    approx(row.speed, 1.25 * (1 - 0.6 + 8 * 2 * 0.5 * 1.5 * 0.3535), 1e-6)
    approx(row.productivity, 0.4, 1e-9)
  })

  it('scales machine speed and module strength with quality', () => {
    const row = calc().makeRow(
      'iron-gear-wheel',
      'iron-gear-wheel',
      {},
      {
        'iron-gear-wheel': {
          machine: 'assembling-machine-3',
          quality: 'legendary',
          modules: ['productivity-module-3@legendary'],
        },
      },
      {}
    )
    approx(row.speed, 3.125 * (1 - 0.6), 1e-9)
    approx(row.productivity, 1.0, 1e-9)
  })

  it('ignores productivity in beacons', () => {
    const row = calc().makeRow(
      'iron-gear-wheel',
      'iron-gear-wheel',
      {},
      {
        'iron-gear-wheel': {
          machine: 'assembling-machine-3',
          beacons: 1,
          beacon_modules: ['productivity-module-3'],
        },
      },
      {}
    )
    assert.equal(row.productivity, 0)
    assert.ok(row.notes.length > 0)
  })

  it('adds research productivity', () => {
    const row = calc().makeRow(
      'plastic-bar',
      'plastic-bar',
      {},
      {
        'plastic-bar': { machine: 'chemical-plant', modules: ['productivity-module-3@legendary'] },
      },
      {}
    )
    approx(row.productivity, 3 * 0.25 + 0.3, 1e-9)
  })

  it("includes the foundry's built-in productivity", () => {
    const rows = byRecipe(
      calc().solve(
        { 'iron-plate': 600 },
        { recipeChoices: { 'iron-plate': 'casting-iron' }, planet: 'vulcanus' }
      )
    )
    assert.equal(rows['casting-iron']!.machine, 'foundry')
    approx(rows['casting-iron']!.productivity_bonus, 0.5, 1e-9)
  })

  it('handles oil byproducts and never uses barrels as a source', () => {
    const result = calc().solve(
      { 'plastic-bar': 600 },
      {
        defaultSetup: { machine: 'chemical-plant' },
        recipeChoices: { 'petroleum-gas': 'advanced-oil-processing' },
      }
    )
    assert.ok(!('empty-crude-oil-barrel' in byRecipe(result)))
    assert.equal(result.cycles_treated_as_raw, null)
    assert.ok('crude-oil' in result.raw_inputs_per_min)
    assert.deepEqual(
      new Set(Object.keys(result.byproducts_per_min)),
      new Set(['heavy-oil', 'light-oil'])
    )
  })

  it('includes mining productivity in drill estimates', () => {
    const result = calc().solve(
      { 'iron-plate': 60 },
      { defaultSetup: { machine: 'electric-furnace' }, drill: 'electric-mining-drill' }
    )
    const iron = result.mining.find((m) => m.item === 'iron-ore')!
    approx(iron.per_drill_per_min, 30 * 1.5, 1e-9)
  })

  it('produces flows that conserve each item between suppliers and consumers', () => {
    const result = calc().solve(
      { 'electronic-circuit': 120 },
      {
        defaultSetup: { machine: 'assembling-machine-2' },
        rawItems: ['iron-plate', 'copper-plate'],
      }
    )
    const cable = result.flows.filter((f) => f.item === 'copper-cable')
    assert.deepEqual(
      cable.map((f) => [f.from, f.to]),
      [['recipe:copper-cable', 'recipe:electronic-circuit']]
    )
    approx(cable[0]!.rate, 360)
    const target = result.flows.find((f) => f.to === 'target:electronic-circuit')!
    approx(target.rate, 120)
    assert.ok(
      result.flows.some((f) => f.from === 'raw:copper-plate' && f.to === 'recipe:copper-cable')
    )
  })

  it('splits a byproduct between its consumers and the surplus sink', () => {
    const result = calc().solve(
      { 'plastic-bar': 600 },
      {
        defaultSetup: { machine: 'chemical-plant' },
        recipeChoices: { 'petroleum-gas': 'advanced-oil-processing' },
      }
    )
    assert.ok(
      result.flows.some(
        (f) => f.from === 'recipe:advanced-oil-processing' && f.to === 'byproduct:light-oil'
      )
    )
    assert.ok(result.flows.some((f) => f.item === 'petroleum-gas' && f.to === 'recipe:plastic-bar'))
  })

  it('fills module slots and rejects overfull specs', () => {
    assert.deepEqual(fillSlots(['1x speed-module-3', 'productivity-module-3@rare'], 4), [
      [1, 'speed-module-3', 'normal'],
      [3, 'productivity-module-3', 'rare'],
    ])
    assert.throws(() => fillSlots(['5x speed-module-3'], 4), CalcError)
  })

  it('rejects unknown items', () => {
    assert.throws(() => calc().solve({ 'not-an-item': 1 }), CalcError)
  })
})
