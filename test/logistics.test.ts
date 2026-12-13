import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildLogisticsReport,
  classifyShortfall,
  MULTI_NETWORK_LIMIT,
  type RawLogisticNetwork,
  type ShortfallInput,
} from '../src/logistics.ts'
import type { Shortfall } from '../src/shared/types.ts'

const base: ShortfallInput = {
  missing: 100,
  available_stock: 500,
  available_logistic_robots: 50,
  total_logistic_robots: 200,
  waiting_to_charge: 0,
}
const classify = (overrides: Partial<ShortfallInput>) =>
  classifyShortfall({ ...base, ...overrides })

function network(id: number, shortfalls: RawLogisticNetwork['shortfalls']): RawLogisticNetwork {
  return {
    network_id: id,
    surface: 'nauvis',
    sample_position: '[gps=0,0,nauvis]',
    roboports: 4,
    mobile: false,
    logistic_robots: { total: 100, available: 10 },
    construction_robots: { total: 50, available: 50 },
    charging: { charging: 2, waiting: 0, busiest_roboports: {} },
    storage: { slots: 48, free_slots: 40, top_items: {} },
    shortfalls,
  }
}

function shortfall(name: string, missing: number, availableStock = 0): Shortfall {
  return {
    name,
    quality: 'normal',
    missing,
    requesters: 1,
    requester_positions: ['[gps=1,2,nauvis]'],
    available_stock: availableStock,
  }
}

describe('classifyShortfall', () => {
  it('reports items with no stock as not in the network', () => {
    assert.equal(classify({ available_stock: 0, available_logistic_robots: 0 }), 'not_in_network')
  })

  it('reports stock below the shortfall as insufficient', () => {
    assert.equal(classify({ available_stock: 99 }), 'insufficient_stock')
  })

  it('treats stock equal to the shortfall as enough', () => {
    assert.equal(classify({ available_stock: 100 }), 'in_progress')
  })

  it('reports busy robots when stock exists but no robot is free', () => {
    assert.equal(classify({ available_logistic_robots: 0, waiting_to_charge: 150 }), 'robots_busy')
  })

  it('reports congestion when more than 20% of robots wait to charge', () => {
    assert.equal(classify({ waiting_to_charge: 41 }), 'charging_congestion')
  })

  it('does not report congestion at exactly 20%', () => {
    assert.equal(classify({ waiting_to_charge: 40 }), 'in_progress')
  })
})

describe('buildLogisticsReport', () => {
  it("classifies shortfalls with their network's robot counts", () => {
    const report = buildLogisticsReport({
      networks: [network(1, [shortfall('iron-plate', 50, 500), shortfall('copper-plate', 20)])],
    })
    assert.deepEqual(
      report.unfulfilled.map((row) => [row.name, row.cause, row.network_id]),
      [
        ['iron-plate', 'in_progress', 1],
        ['copper-plate', 'not_in_network', 1],
      ]
    )
    assert.equal(report.networks[0]?.unfulfilled_count, 2)
    assert.ok(!('shortfalls' in report.networks[0]!))
  })

  it("normalizes Lua's empty tables to arrays", () => {
    assert.deepEqual(
      buildLogisticsReport({ networks: {}, note: 'No logistic networks on nauvis.' }),
      {
        networks: [],
        unfulfilled: [],
        note: 'No logistic networks on nauvis.',
      }
    )
    assert.deepEqual(buildLogisticsReport({ networks: [network(1, {})] }).unfulfilled, [])
  })

  it('lists every shortfall for a single network', () => {
    const rows = Array.from({ length: 20 }, (_, i) => shortfall(`item-${i}`, i + 1))
    assert.equal(buildLogisticsReport({ networks: [network(1, rows)] }).unfulfilled.length, 20)
  })

  it('keeps the biggest shortfalls overall across networks', () => {
    const rows = (offset: number) =>
      Array.from({ length: 10 }, (_, i) => shortfall(`item-${offset + i}`, offset + i + 1))
    const report = buildLogisticsReport({ networks: [network(1, rows(0)), network(2, rows(10))] })
    assert.equal(report.unfulfilled.length, MULTI_NETWORK_LIMIT)
    assert.equal(report.unfulfilled[0]?.missing, 20)
    assert.equal(report.unfulfilled.at(-1)?.missing, 6)
    assert.deepEqual(
      report.networks.map((row) => row.unfulfilled_count),
      [10, 10]
    )
  })

  it('skips shortfalls on mobile networks', () => {
    const report = buildLogisticsReport({
      networks: [{ ...network(1, [shortfall('iron-plate', 50, 500)]), mobile: true }],
    })
    assert.deepEqual(report.unfulfilled, [])
    assert.equal(report.networks[0]?.unfulfilled_count, 0)
    assert.equal(report.networks[0]?.mobile, true)
  })

  it('does not apply the multi-network limit for one fixed network plus mobile networks', () => {
    const rows = Array.from({ length: 20 }, (_, i) => shortfall(`item-${i}`, i + 1))
    const report = buildLogisticsReport({
      networks: [
        network(1, rows),
        { ...network(2, [shortfall('iron-plate', 5, 500)]), mobile: true },
      ],
    })
    assert.equal(report.unfulfilled.length, 20)
    assert.equal(report.networks.length, 2)
  })

  it("passes each network's robot and charging counts to the classifier", () => {
    const report = buildLogisticsReport({
      networks: [
        {
          ...network(1, [shortfall('iron-plate', 10, 500)]),
          logistic_robots: { total: 100, available: 0 },
        },
        {
          ...network(2, [shortfall('iron-plate', 10, 500)]),
          logistic_robots: { total: 100, available: 10 },
          charging: { charging: 2, waiting: 21, busiest_roboports: {} },
        },
      ],
    })
    const causeOf = (networkId: number) =>
      report.unfulfilled.find((row) => row.network_id === networkId)?.cause
    assert.equal(causeOf(1), 'robots_busy')
    assert.equal(causeOf(2), 'charging_congestion')
  })
})
