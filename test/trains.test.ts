import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { Station } from '../src/shared/types.ts'
import {
  buildTrainsReport,
  NO_LIMIT,
  stationRollups,
  trainProblems,
  type RawTrain,
  type RawTrainStop,
} from '../src/trains.ts'

const IRON = '[item=iron-ore] Load'

function train(id: number, state: string, overrides: Partial<RawTrain> = {}): RawTrain {
  return { id, state, surface: 'nauvis', position: `[gps=${id},0,nauvis]`, speed: 0, ...overrides }
}

function stop(name: string, overrides: Partial<RawTrainStop> = {}): RawTrainStop {
  return {
    name,
    surface: 'nauvis',
    position: '[gps=0,0,nauvis]',
    limit: 2,
    count: 0,
    priority: 50,
    status: 'waiting_for_train',
    ...overrides,
  }
}

function station(overrides: Partial<Station> = {}): Station {
  return {
    name: IRON,
    surface: 'nauvis',
    stops: 1,
    limit: 2,
    assigned: 2,
    heading: 2,
    queued: 1,
    full: true,
    ...overrides,
  }
}

const kinds = (trains: RawTrain[], stations: Station[] = []) =>
  trainProblems(trains, stations).map((problem) => problem.kind)

describe('stationRollups', () => {
  it('groups stops by name and surface and sums limits and assigned trains', () => {
    const stations = stationRollups(
      [],
      [stop(IRON, { count: 1 }), stop(IRON, { count: 2 }), stop(IRON, { surface: 'fulgora' })]
    )
    assert.deepEqual(
      stations.map((row) => [row.surface, row.stops, row.limit, row.assigned]),
      [
        ['fulgora', 1, 2, 0],
        ['nauvis', 2, 4, 3],
      ]
    )
  })

  it('treats no limit as never full', () => {
    const [row] = stationRollups(
      [],
      [stop(IRON, { limit: NO_LIMIT, count: 9 }), stop(IRON, { limit: 2 })]
    )
    assert.equal(row?.limit, null)
    assert.equal(row?.full, false)
  })

  it('is full only at or above a finite limit', () => {
    assert.equal(stationRollups([], [stop(IRON, { count: 1 })])[0]?.full, false)
    assert.equal(stationRollups([], [stop(IRON, { count: 2 })])[0]?.full, true)
  })

  it('treats a limit of 0 as full', () => {
    assert.equal(stationRollups([], [stop(IRON, { limit: 0, count: 0 })])[0]?.full, true)
  })

  it('counts trains heading there and queues only signal waits and full destinations', () => {
    const trains = [
      train(1, 'on_the_path', { destination: IRON }),
      train(2, 'wait_signal', { destination: IRON }),
      train(3, 'destination_full', { destination: IRON }),
      train(4, 'wait_station', { station: IRON, destination: IRON }),
      train(5, 'wait_signal', { destination: 'Unload' }),
      train(6, 'wait_signal', { destination: IRON, surface: 'fulgora' }),
    ]
    const [row] = stationRollups(trains, [stop(IRON)])
    assert.equal(row?.heading, 4)
    assert.equal(row?.queued, 2)
  })
})

describe('trainProblems', () => {
  it('flags no path, full destination, and no schedule', () => {
    assert.deepEqual(kinds([train(1, 'no_path')]), ['no_path'])
    assert.deepEqual(kinds([train(1, 'destination_full')]), ['destination_full'])
    assert.deepEqual(kinds([train(1, 'no_schedule')]), ['no_schedule'])
  })

  it('does not flag signal waits or manual trains', () => {
    assert.deepEqual(kinds([train(1, 'wait_signal'), train(2, 'manual_control')]), [])
  })

  it('orders flagged trains before full stations', () => {
    const trains = [train(1, 'no_schedule'), train(2, 'destination_full'), train(3, 'no_path')]
    assert.deepEqual(kinds(trains, [station()]), [
      'no_path',
      'destination_full',
      'no_schedule',
      'station_full',
    ])
  })

  it('does not flag a full station with nothing queued', () => {
    assert.deepEqual(kinds([], [station({ queued: 0 })]), [])
  })

  it('names the surface of a full station', () => {
    const [problem] = trainProblems([], [station({ surface: 'fulgora', queued: 3 })])
    assert.equal(problem?.message, `${IRON} on fulgora is full with 3 queued`)
  })

  it('names the train and its destination', () => {
    const [problem] = trainProblems([train(7, 'no_path', { destination: IRON })], [])
    assert.equal(problem?.train, 7)
    assert.match(problem?.message ?? '', /7/)
    assert.ok(problem?.message.includes(IRON))
  })
})

describe('buildTrainsReport', () => {
  it('summarizes states, problem trains, and stations', () => {
    const report = buildTrainsReport({
      trains: [
        train(1, 'wait_station', { station: IRON, destination: IRON }),
        train(2, 'wait_signal', { destination: IRON, signal: '[gps=5,5,nauvis]' }),
        train(3, 'on_the_path', { speed: 0.77, destination: 'Unload' }),
        train(4, 'manual_control', { speed: -0.5 }),
      ],
      stops: [stop(IRON, { count: 2 })],
    })
    assert.deepEqual(report.state_counts, {
      wait_station: 1,
      wait_signal: 1,
      on_the_path: 1,
      manual_control: 1,
    })
    assert.deepEqual(
      report.problem_trains.map((row) => row.id),
      [2, 4]
    )
    assert.equal(report.problem_trains[1]?.speed_kmh, 108)
    assert.ok(!('speed' in report.problem_trains[0]!))
    assert.equal(report.stations.length, 1)
    assert.equal(report.station_detail, undefined)
    assert.equal(report.train_detail, undefined)
  })

  it('adds station detail with stops, trains heading there, and serving trains', () => {
    const report = buildTrainsReport({
      trains: [
        train(1, 'wait_signal', { destination: IRON }),
        train(2, 'on_the_path', { destination: 'Unload' }),
      ],
      stops: [
        stop(IRON, { serving: [3, 1] }),
        stop(IRON, { limit: NO_LIMIT, serving: [1, 2] }),
        stop('Unload'),
      ],
      station: IRON,
    })
    const detail = report.station_detail
    assert.equal(detail?.stops.length, 2)
    assert.equal(detail?.stops[1]?.limit, null)
    assert.ok(!('serving' in detail!.stops[0]!))
    assert.deepEqual(
      detail?.heading.map((row) => row.id),
      [1]
    )
    assert.deepEqual(detail?.serving, [1, 2, 3])
  })

  it('adds train detail with schedule text and normalized lists', () => {
    const report = buildTrainsReport({
      trains: [
        train(7, 'wait_station', {
          station: IRON,
          group: '',
          locomotives: 2,
          cargo_wagons: 4,
          fluid_wagons: 0,
          weight: 100000,
          stops: [
            { station: IRON, current: true, temporary: false, conditions: [{ type: 'full' }] },
            { station: 'Unload', current: false, temporary: true, conditions: {} },
          ],
          interrupts: {},
          cargo: {},
          path: { traveled: 10, total: 100 },
        }),
      ],
      stops: {},
      train: 7,
    })
    const detail = report.train_detail
    assert.deepEqual(detail?.stops, [
      { station: IRON, current: true, temporary: false, wait: 'full cargo' },
      { station: 'Unload', current: false, temporary: true, wait: 'no wait conditions' },
    ])
    assert.deepEqual(detail?.interrupts, [])
    assert.deepEqual(detail?.cargo, [])
    assert.equal(detail?.locomotives, 2)
    assert.equal(detail?.group, undefined)
    assert.deepEqual(detail?.path, { traveled: 10, total: 100 })
  })

  it('normalizes empty lists', () => {
    assert.deepEqual(buildTrainsReport({ trains: {}, stops: {}, note: 'No trains yet.' }), {
      state_counts: {},
      problem_trains: [],
      stations: [],
      problems: [],
      note: 'No trains yet.',
    })
  })
})
