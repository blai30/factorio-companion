import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildPowerReport,
  nightDeficitJoules,
  powerWarnings,
  type RawPowerNetwork,
} from '../src/power.ts'
import { formatDuration } from '../src/shared/types.ts'

const ACCUMULATOR_JOULES = 5e6
const DAYLIGHT = { ticks_per_day: 25000, dusk: 0.25, evening: 0.45, morning: 0.55, dawn: 0.75 }

function rawNetwork(overrides: Partial<RawPowerNetwork> = {}): RawPowerNetwork {
  return {
    surface: 'nauvis',
    network_id: 1,
    poles: 120,
    sample_pole: '[gps=0,0,nauvis]',
    consumption: '5.00 MW',
    production: '5.00 MW',
    capacity: '10.00 MW',
    consumption_watts: 5e6,
    production_watts: 5e6,
    capacity_watts: 10e6,
    solar_capacity_watts: 0,
    satisfaction: 1,
    accumulator_buffer_joules: 0,
    accumulator_output_watts: 0,
    lightning_attractors: 0,
    lightning_hour_watts: 0,
    demand_hour_watts: 5e6,
    top_consumers: [{ name: 'assembling-machine-2', watts: 3e6, power: '3.00 MW' }],
    top_producers: [{ name: 'steam-engine', watts: 5e6, power: '5.00 MW' }],
    ...overrides,
  }
}

// 10 MW drawn from 20 MW of solar and nothing else.
const SOLAR_ONLY = {
  consumption_watts: 10e6,
  production_watts: 10e6,
  capacity_watts: 20e6,
  solar_capacity_watts: 20e6,
  daylight: DAYLIGHT,
}

// Fulgora: 2 MW of solar, everything else from lightning and accumulators.
const LIGHTNING = {
  consumption_watts: 128e6,
  production_watts: 128e6,
  capacity_watts: 2e6,
  solar_capacity_watts: 2e6,
  lightning_attractors: 186,
  lightning_hour_watts: 43e6,
  demand_hour_watts: 128e6,
}

const kinds = (network: RawPowerNetwork) =>
  powerWarnings(network, ACCUMULATOR_JOULES).map((warning) => warning.kind)

describe('powerWarnings', () => {
  it('flags overloaded without also flagging near capacity', () => {
    assert.deepEqual(kinds(rawNetwork({ satisfaction: 0.8, consumption_watts: 12e6 })), [
      'overloaded',
    ])
  })

  it('flags near capacity from exactly 0.9 load', () => {
    assert.deepEqual(kinds(rawNetwork({ consumption_watts: 9e6 })), ['near_capacity'])
    assert.deepEqual(kinds(rawNetwork({ consumption_watts: 8.9e6 })), [])
  })

  it('flags a night shortfall with the number of accumulators missing', () => {
    const warnings = powerWarnings(
      rawNetwork({ ...SOLAR_ONLY, accumulator_buffer_joules: 400e6 }),
      ACCUMULATOR_JOULES
    )
    assert.deepEqual(
      warnings.map((warning) => warning.kind),
      ['night_shortfall']
    )
    assert.match(warnings[0]!.message, /833 MJ/)
    assert.match(warnings[0]!.message, /400 MJ/)
    assert.match(warnings[0]!.message, /87 more accumulators/)
  })

  it('skips the night check when accumulators cover the night', () => {
    assert.deepEqual(kinds(rawNetwork({ ...SOLAR_ONLY, accumulator_buffer_joules: 900e6 })), [])
  })

  it('skips the night check without daylight, without solar, or when other generators cover it', () => {
    assert.deepEqual(kinds(rawNetwork({ ...SOLAR_ONLY, daylight: undefined })), [])
    assert.deepEqual(kinds(rawNetwork({ consumption_watts: 4e6, daylight: DAYLIGHT })), [])
    assert.deepEqual(kinds(rawNetwork({ ...SOLAR_ONLY, capacity_watts: 30e6 })), [])
  })

  it('flags draining only when charge is low and accumulators are discharging', () => {
    const accumulators = { accumulator_buffer_joules: 100e6, accumulator_output_watts: 2e6 }
    assert.deepEqual(kinds(rawNetwork({ ...accumulators, accumulator_charge: 0.1 })), ['draining'])
    assert.deepEqual(
      kinds(rawNetwork({ ...accumulators, accumulator_charge: 0.1, accumulator_output_watts: 0 })),
      []
    )
    assert.deepEqual(kinds(rawNetwork({ ...accumulators, accumulator_charge: 0.5 })), [])
  })

  it('flags a lightning deficit instead of load on lightning networks', () => {
    const warnings = powerWarnings(rawNetwork(LIGHTNING), ACCUMULATOR_JOULES)
    assert.deepEqual(
      warnings.map((warning) => warning.kind),
      ['lightning_deficit']
    )
    assert.match(warnings[0]!.message, /43\.0 MW/)
    assert.match(warnings[0]!.message, /83\.0 MW short/)
    assert.match(warnings[0]!.message, /storage empty\)/)
    assert.deepEqual(kinds(rawNetwork({ ...LIGHTNING, lightning_hour_watts: 130e6 })), [])
  })

  it('ignores a lightning gap under 5% of demand', () => {
    assert.deepEqual(kinds(rawNetwork({ ...LIGHTNING, lightning_hour_watts: 121e6 })), [])
  })

  it('ignores a lightning gap that storage covers for over an hour', () => {
    assert.deepEqual(
      kinds(rawNetwork({ ...LIGHTNING, accumulator_buffer_joules: 1e12, accumulator_charge: 1 })),
      []
    )
  })

  it('says how long storage lasts against a lightning gap', () => {
    // An 83 MW gap empties 12 minutes of storage.
    const warnings = powerWarnings(
      rawNetwork({
        ...LIGHTNING,
        accumulator_buffer_joules: 83e6 * 720,
        accumulator_charge: 1,
      }),
      ACCUMULATOR_JOULES
    )
    assert.deepEqual(
      warnings.map((warning) => warning.kind),
      ['lightning_deficit']
    )
    assert.match(warnings[0]!.message, /storage empty in ~12 min/)
  })

  it('skips the night check on lightning networks', () => {
    assert.deepEqual(kinds(rawNetwork({ ...LIGHTNING, daylight: DAYLIGHT })), ['lightning_deficit'])
  })

  it('orders lightning deficit before draining', () => {
    assert.deepEqual(
      kinds(
        rawNetwork({
          ...LIGHTNING,
          accumulator_buffer_joules: 1e9,
          accumulator_charge: 0.1,
          accumulator_output_watts: 80e6,
        })
      ),
      ['lightning_deficit', 'draining']
    )
  })

  it('rounds satisfaction down so near-full supply never reads 100%', () => {
    const warnings = powerWarnings(rawNetwork({ satisfaction: 0.999 }), ACCUMULATOR_JOULES)
    assert.match(warnings[0]!.message, /\(99% satisfied\)/)
  })

  it('pluralizes the missing accumulators and omits them without a unit size', () => {
    // 833 MJ needed with 1 accumulator (5 MJ) short.
    const buffer = nightDeficitJoules(SOLAR_ONLY, DAYLIGHT) - 4e6
    const network = rawNetwork({ ...SOLAR_ONLY, accumulator_buffer_joules: buffer })
    assert.match(powerWarnings(network, ACCUMULATOR_JOULES)[0]!.message, /1 more accumulator\)/)
    assert.doesNotMatch(powerWarnings(network, 0)[0]!.message, /more accumulator/)
    const missing = powerWarnings(network, undefined)[0]!
    assert.equal(missing.kind, 'night_shortfall')
    assert.doesNotMatch(missing.message, /more accumulator/)
  })
})

describe('unit prefixes', () => {
  it('rolls a value that rounds to 1000 into the next unit', () => {
    const message = powerWarnings(
      rawNetwork({
        ...LIGHTNING,
        capacity_watts: 0,
        lightning_hour_watts: 999.6,
        demand_hour_watts: 5e3,
      }),
      ACCUMULATOR_JOULES
    )[0]!.message
    assert.match(message, /averaged 1\.0 kW over/)
  })
})

describe('formatDuration', () => {
  it('reads empty, under a minute, minutes, and hours', () => {
    assert.equal(formatDuration(0), 'empty')
    assert.equal(formatDuration(30), '<1 min')
    assert.equal(formatDuration(720), '~12 min')
    assert.equal(formatDuration(7200), '~2.0 h')
  })
})

describe('nightDeficitJoules', () => {
  it('adds up the shortfall over the ramps and the dark part of the day', () => {
    // Shortfall starts halfway down each ramp: 0.1 day averaging 5 MW, 0.1 day at 10 MW, 0.1 day averaging 5 MW.
    // That is 2 MW for a full day of 25000 / 60 seconds.
    const expected = 2e6 * (25000 / 60)
    assert.ok(Math.abs(nightDeficitJoules(SOLAR_ONLY, DAYLIGHT) - expected) < 1)
  })

  it('is zero when other generators cover consumption', () => {
    assert.equal(nightDeficitJoules({ ...SOLAR_ONLY, capacity_watts: 30e6 }, DAYLIGHT), 0)
  })
})

describe('buildPowerReport', () => {
  it('sorts by consumption, normalizes Lua lists, and computes load', () => {
    const report = buildPowerReport({
      accumulator_unit_joules: ACCUMULATOR_JOULES,
      networks: [
        rawNetwork({ network_id: 2, consumption_watts: 1e6, top_producers: {} }),
        rawNetwork({ network_id: 1, consumption_watts: 5e6 }),
      ],
    })
    assert.deepEqual(
      report.networks.map((network) => network.network_id),
      [1, 2]
    )
    assert.deepEqual(report.networks[1]!.top_producers, [])
    assert.equal(report.networks[0]!.load, 0.5)
    assert.ok(!('daylight' in report.networks[0]!))
    assert.ok(!('accumulator_output_watts' in report.networks[0]!))
    assert.match(report.note, /current average/)
  })

  it('has no load or load warnings without generators', () => {
    const report = buildPowerReport({
      accumulator_unit_joules: ACCUMULATOR_JOULES,
      networks: [rawNetwork({ capacity_watts: 0, satisfaction: undefined })],
    })
    assert.equal(report.networks[0]!.load, null)
    assert.deepEqual(report.networks[0]!.warnings, [])
  })

  it('reports lightning instead of load and strips raw lightning fields', () => {
    const report = buildPowerReport({
      accumulator_unit_joules: ACCUMULATOR_JOULES,
      networks: [rawNetwork(LIGHTNING)],
    })
    const network = report.networks[0]!
    assert.equal(network.load, null)
    assert.deepEqual(network.lightning, { attractors: 186, average_watts: 43e6 })
    assert.ok(!('lightning_attractors' in network))
    assert.ok(!('lightning_hour_watts' in network))
    assert.ok(!('demand_hour_watts' in network))
    assert.equal(
      buildPowerReport({ accumulator_unit_joules: 1, networks: [rawNetwork()] }).networks[0]!
        .lightning,
      undefined
    )
  })

  it('reports how long stored energy lasts when generators fall short', () => {
    const build = (overrides: Partial<RawPowerNetwork>) =>
      buildPowerReport({
        accumulator_unit_joules: ACCUMULATOR_JOULES,
        networks: [rawNetwork(overrides)],
      }).networks[0]!.runtime_seconds
    // 600 MJ stored, 10 MW gap with only solar.
    assert.equal(
      build({
        consumption_watts: 10e6,
        capacity_watts: 20e6,
        solar_capacity_watts: 20e6,
        accumulator_buffer_joules: 1.2e9,
        accumulator_charge: 0.5,
        daylight: DAYLIGHT,
      }),
      60
    )
    // Non-solar generators cover consumption.
    assert.equal(build({ accumulator_buffer_joules: 1.2e9, accumulator_charge: 0.5 }), undefined)
    // No accumulators.
    assert.equal(build({ consumption_watts: 10e6, capacity_watts: 0 }), undefined)
  })

  it('handles an empty Lua table', () => {
    assert.deepEqual(
      buildPowerReport({ accumulator_unit_joules: ACCUMULATOR_JOULES, networks: {} }).networks,
      []
    )
  })
})

describe('space platform networks', () => {
  const platform = (overrides: Partial<RawPowerNetwork> = {}) =>
    rawNetwork({
      surface: 'platform-1',
      poles: 0,
      sample_pole: undefined,
      consumption_watts: 1e6,
      capacity_watts: 2e6,
      solar_capacity_watts: 2e6,
      accumulator_charge: 1,
      accumulator_buffer_joules: 50e6,
      ...overrides,
    })
  const only = (network: RawPowerNetwork) => buildPowerReport({ networks: [network] }).networks[0]!

  it('counts on solar all the time, since night never comes', () => {
    const network = only(platform())
    assert.equal(network.runtime_seconds, undefined)
    assert.equal(network.load, 0.5)
    assert.deepEqual(network.warnings, [])
  })

  it('estimates storage runtime when solar falls short', () => {
    assert.equal(
      only(platform({ capacity_watts: 0.5e6, solar_capacity_watts: 0.5e6 })).runtime_seconds,
      100
    )
  })
})
